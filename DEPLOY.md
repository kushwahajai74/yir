# Deploying to your Oracle VPS (next to your existing Caddy site)

One container (`yir`) holds the API and the built frontend, with SQLite on a Docker volume. It listens only on the VPS's
loopback (`127.0.0.1:3100`); your existing Caddy forwards a hostname to it and handles HTTPS. Nothing about your other
project changes except one new block in its Caddyfile.

## Before you start (2 minutes, on the server)

```bash
ssh <your-vps>
docker --version && docker compose version     # both must print a version; if not, see step 1
curl -s https://api.ipify.org; echo            # your public IP, e.g. 129.146.10.20
```

Your hostname is the IP with dashes plus `.sslip.io`: `129.146.10.20` becomes `129-146-10-20.sslip.io`.

## 1. Install Docker (skip if step above printed versions)

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"      # then log out and back in once
```

## 2. Get the code onto the server (pick one)

**A. Build on the server** (needs the repo reachable by `git`):

```bash
git clone <your-repo-url> ~/yir && cd ~/yir
```

**B. Build on your Mac and ship the image** (no git needed on the server; your Mac is arm64, same as Oracle's free VMs):

```bash
# on your Mac, in the project folder
docker compose build
docker save yir:latest | gzip | ssh <your-vps> 'gunzip | docker load'
ssh <your-vps> 'mkdir -p ~/yir/deploy'
scp docker-compose.yml <your-vps>:~/yir/
scp deploy/env.production.example deploy/backup.sh <your-vps>:~/yir/deploy/
```

If your VPS turns out to be x86 (not ARM), build with `docker buildx build --platform linux/amd64 -t yir:latest .` instead.

## 3. Configure (on the server)

```bash
cd ~/yir
cp deploy/env.production.example .env.production
nano .env.production            # paste your GEMINI_API_KEY
chmod 600 .env.production
```

## 4. Start it

```bash
docker compose up -d --build    # option A (builds here; the first build takes several minutes because SQLite's native module compiles)
docker compose up -d            # option B (image already loaded)

docker compose ps               # STATUS should become "healthy"
curl -s http://127.0.0.1:3100/api/health
```

## 5. Tell Caddy about it

Add the block from `deploy/Caddyfile.example` (with your hostname) to the Caddyfile that serves your other project, then:

```bash
# Caddy installed directly on the VPS:
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
# Caddy running in Docker (use its container name and config path):
docker exec <caddy-container> caddy validate --config /etc/caddy/Caddyfile && docker exec <caddy-container> caddy reload --config /etc/caddy/Caddyfile
```

`validate` first means a typo cannot take your other site down, and `reload` is graceful (no dropped connections).
Ports 80 and 443 are already open because your existing site uses them. Within a minute Caddy fetches a certificate, then
open `https://129-146-10-20.sslip.io` (your hostname).

## 6. Backups (do this once)

```bash
./deploy/backup.sh                                   # try it
( crontab -l 2>/dev/null; echo '15 3 * * * '"$HOME"'/yir/deploy/backup.sh >> '"$HOME"'/yir-backups/backup.log 2>&1' ) | crontab -
```

Keeps the 14 newest snapshots in `~/yir-backups`. They contain private notes, so they stay owner-only; copy them off the VPS now and then.

## Why updates are fast

Docker caches every build step. The slow ones (installing packages, compiling SQLite) only rerun when `package-lock.json`
changes. A normal code change reruns just the last two steps: about 5 seconds on a laptop, expect under a minute on the free
ARM VM. So after the first long build, routine deploys are:

```bash
git pull && docker compose up -d --build     # builds first, then swaps the container: a second or two of downtime
```

- Prefer this over shipping the whole image (option 2B) for routine updates: `docker save` sends about 400 MB every time,
  while `git pull` sends only your changed files and the server reuses its cache. Use 2B for the very first deploy or if the
  server has no access to your repo.
- If you ever want image-based deploys, push to a registry (GitHub Container Registry is free): the server then downloads only
  the layers that changed, usually a few MB.
- Don't run `docker system prune -a` on the server: it deletes the build cache and makes the next deploy slow again.
- Keep the first build's duration in mind: several minutes on the free VM, once.

## Day-to-day

| Task | Command (in `~/yir`) |
|---|---|
| Logs | `docker compose logs -f --tail 50` |
| Restart | `docker compose restart` |
| Update (option A) | `git pull && docker compose up -d --build` |
| Update (option B) | repeat step 2B, then `docker compose up -d` |
| Roll back | `docker tag yir:previous yir:latest && docker compose up -d` (tag the old image before updating: `docker tag yir:latest yir:previous`) |
| Resource use | `docker stats yir` |
| Stop (keeps data) | `docker compose down` |
| Remove everything including data | `docker compose down -v` (irreversible) |

## Check it worked

- The address shows a padlock, the landing page loads, and **Start** opens the app.
- Load the demo team year, unlock Aarav with `1111`, and open Insights.
- `docker compose restart`, reload the page: your workspace is still there.
- Open a story's public link on your phone over mobile data.

## Things to know

- **Oracle idle reclamation:** free instances that sit idle for a long stretch can be reclaimed. Check Oracle's current policy; regular use or upgrading the account to pay-as-you-go (still within free limits) avoids it.
- **Abuse limits** are built in: 10 wrong PINs per address and member, 30 per member from anywhere, 30 AI calls per address per 10 minutes, 10 new workspaces per address per hour. A restart clears the counters.
- **Gemini quota is shared by everyone who uses the site** (free tier: about 20 reasoning requests a day). When it runs out the app falls back to the lighter model; if both are exhausted users see a "rate limited, retry" banner.
- **The demo endpoints are public** and their PINs are fixed (`1111`, `2222`): fine for a demo, so don't put real data in a demo workspace.
- **Memory and CPU caps** (512 MB, 1 CPU) keep this app from affecting your other project.
