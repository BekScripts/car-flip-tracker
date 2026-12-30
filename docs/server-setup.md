# Install on the home server

Puts the app on a home Linux server and opens it on your phone from anywhere, over HTTPS, through
[Tailscale](https://tailscale.com/docs) only. Nothing is opened to the home network or the internet.

> **Two rules**
>
> - Never use `tailscale funnel`, and never forward a port to the server on your router. Either one
>   puts the app on the public internet.
> - Do not enter real data until backups work (step 9). Without them, losing the server's disk loses
>   everything.

You need a server with Ubuntu or Debian, a user on it that can use `sudo`, and a Tailscale account.
Run every command on the server unless a step says otherwise. Commands were checked against the
linked official docs in December 2026.

## 1. Install Docker

Install the tools used below:

```sh
sudo apt update
sudo apt install git curl openssl
```

Then follow Docker's own steps for [Ubuntu](https://docs.docker.com/engine/install/ubuntu/) or
[Debian](https://docs.docker.com/engine/install/debian/), using the "apt repository" method. They
include removing any Docker packages that came with the system. Do not use the `docker.io` package or
the snap.

Start Docker on every boot, and let your user run it
([docs](https://docs.docker.com/engine/install/linux-postinstall/)):

```sh
sudo systemctl enable docker.service
sudo systemctl enable containerd.service
sudo usermod -aG docker $USER
```

Being in the `docker` group is as powerful as being root, so only add your own user. Log out and back
in, then check the versions:

```sh
docker version --format '{{.Server.Version}}'   # must be 28.0.0 or newer
docker compose version                          # must be 2.24.4 or newer
```

Before 28.0.0, other devices on the home network could reach ports that Docker publishes on
127.0.0.1 only ([docs](https://docs.docker.com/engine/network/port-publishing/)).

## 2. Set up Tailscale

**Pick a neutral machine name first**, such as `homebox`. HTTPS certificates are listed in public
logs, so anyone can see the machine name and the tailnet name. Do not use your name, your address or
anything about cars.

On the server ([docs](https://tailscale.com/docs/install/linux)), with your own machine name:

```sh
curl -fsSL https://tailscale.com/install.sh | sh
sudo systemctl enable --now tailscaled
sudo tailscale up --hostname=homebox
```

Open the link it prints and log in.

In the [admin console](https://console.tailscale.com/admin/machines), in a browser:

1. **Machines**: check that the server has the neutral name. If not, open the menu at the end of its
   row and choose **Edit machine name** ([docs](https://tailscale.com/kb/1098/machine-names)).
2. In the same menu, choose **Disable key expiry**, or the server drops off Tailscale after some
   months ([docs](https://tailscale.com/kb/1028/key-expiry)). Do this for the server only. Leave it on
   for your phone, which is easier to lose.
3. [**DNS**](https://console.tailscale.com/admin/dns): check that **MagicDNS** is on
   ([docs](https://tailscale.com/kb/1081/magicdns)).
4. On the same page, under **HTTPS Certificates**, choose **Enable HTTPS**
   ([docs](https://tailscale.com/kb/1153/enabling-https)).

On your phone, install Tailscale for [iPhone](https://tailscale.com/kb/1020/install-ios) or
[Android](https://tailscale.com/kb/1079/install-android), log in with the same account and connect.

The app's address will be `https://<machine>.<tailnet>.ts.net`, for example
`https://homebox.yak-bebop.ts.net`. The DNS page shows your tailnet name.

## 3. Get the code

The repository is private, so the server gets its own key that can read this repository and nothing
else ([docs](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys)).
It has no passphrase, so that updates do not ask for one:

```sh
mkdir -p -m 700 ~/.ssh
ssh-keygen -t ecdsa -b 384 -N "" -C "car-flip-tracker server" -f ~/.ssh/car-flip-tracker
cat >> ~/.ssh/config <<'CONFIG'
Host github.com-car-flip-tracker
    Hostname github.com
    IdentityFile ~/.ssh/car-flip-tracker
    IdentitiesOnly yes
CONFIG
cat ~/.ssh/car-flip-tracker.pub
```

On GitHub, open the repository, then **Settings**, **Deploy keys**, **Add deploy key**. Paste the line
printed by the last command. Leave **Allow write access** off.

Test it:

```sh
ssh -T git@github.com-car-flip-tracker
```

The first time, it shows GitHub's fingerprint. Only answer `yes` if it is on
[GitHub's list](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints).
It should then say that you've successfully authenticated.

```sh
git clone git@github.com-car-flip-tracker:BekScripts/car-flip-tracker.git ~/car-flip-tracker
cd ~/car-flip-tracker
```

Run all later commands from this folder.

## 4. Fill in .env

This creates `.env`, readable by your user only, with a random database password:

```sh
install -m 600 .env.example .env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 32)/" .env
chmod 600 .env
nano .env
```

In the editor, set `APP_ORIGIN` to the address from step 2, with no slash at the end:

```sh
APP_ORIGIN=https://homebox.yak-bebop.ts.net
```

If something else on the server already uses port 8080, change `WEB_PORT` too.

Do not change `POSTGRES_PASSWORD` after the first start. Postgres would keep the old one.

## 5. Start the app

```sh
scripts/deploy.sh
```

The first run takes a few minutes. It ends with `Deployed` and the commit. If it stops with an error,
fix what it says and run it again.

Create your user. It asks for a password of at least 12 characters:

```sh
docker compose exec api python -m app.cli create-user you@example.com
```

## 6. Open it to your own devices

Use your `WEB_PORT` if it is not 8080 ([docs](https://tailscale.com/docs/reference/tailscale-cli/serve)):

```sh
sudo tailscale serve --bg 8080
tailscale serve status
```

The status must show your `https://` address with `proxy http://127.0.0.1:8080`. This stays on after a
reboot.

Check that Funnel, which would make it public, is off
([docs](https://tailscale.com/docs/reference/tailscale-cli/funnel)):

```sh
tailscale funnel status
```

It must not say `Funnel on` anywhere. If it does, run `sudo tailscale funnel reset`, then this step
again.

## 7. Check it

1. **From anywhere:** on the phone, turn Wi-Fi off, connect Tailscale, open the address and log in.
   The very first time can be slow while the certificate is made.
2. **Not from outside:** turn Tailscale off on the phone and reload. The page must not open, both with
   Wi-Fi off and on your home Wi-Fi.
3. **Not from the home network:** run `hostname -I` on the server to see its addresses. On a device on
   the home Wi-Fi without Tailscale, open `http://<first address>:8080`. It must not open.
4. **After a reboot:** run `sudo reboot`, wait a few minutes without logging in to the server, and open
   the app on the phone again.

## 8. Add it to the home screen

- **iPhone** ([docs](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios)): in
  Safari, open the app, tap **Share**, then **Add to Home Screen**, turn on **Open as Web App** and tap
  **Add**.
- **Android** ([docs](https://support.google.com/chrome/answer/9658361?hl=en&co=GENIE.Platform%3DAndroid)):
  in Chrome, open the app, tap **More**, then **Install and create shortcut**, and follow the steps.

You may have to log in once more there. Tailscale must be connected whenever you use it.

## 9. Backups

Every night the server backs up the database with [restic](https://restic.readthedocs.io/), encrypts
it before it leaves the house, and sends it to a storage bucket outside the house. Any storage that
speaks the S3 protocol works, such as Backblaze B2, Cloudflare R2, Wasabi or Amazon S3, so you can
switch provider later.

**At the provider**, in a browser: create a private bucket, then an access key that can only use that
bucket. Note the bucket's S3 endpoint, shown on the bucket's page.

**On the server**, this creates `backup.env`, readable by your user only, with a random encryption
password:

```sh
install -m 600 backup.env.example backup.env
sed -i "s|^RESTIC_PASSWORD=.*|RESTIC_PASSWORD=$(openssl rand -base64 33)|" backup.env
nano backup.env
```

In the editor, set `RESTIC_REPOSITORY` to `s3:` followed by the endpoint, the bucket and a folder name,
and fill in the access key.

**Keep a copy of `backup.env` away from the server**, for example in a password manager or printed on
paper. It holds the encryption password: without it, nobody can open the backups, not even you. If the
server dies, it goes with it.

Set up the storage, then take the first backup and test restoring it:

```sh
scripts/backup.sh init
scripts/backup.sh
scripts/restore-test.sh
```

Each one ends with `Backup done`, `Restore test passed` or an error. Then run them on a schedule:

```sh
scripts/install-backup-timers.sh
```

It asks for your `sudo` password and lists the two timers:

- **Backup** every night at 03:30. It keeps every backup of the last 3 days, and before that the last
  backup of each of the last 7 days, 4 weeks and 12 months. It deletes older ones, and checks that
  the stored backups are intact.
- **Restore test** every Sunday at 05:00. It reads back a tenth of the stored data to find damage,
  restores the latest backup into a separate database, checks that the migrations and the data match
  the backup, then deletes that database.

If the server was off at that time, they run as soon as it is back on. Only one backup, restore or
restore test runs at a time; the next one waits.

`scripts/deploy.sh` also backs up before every update, since an update can change the database.

**Check** when the last good backup and restore test ran, and see the logs of the last runs:

```sh
cat backup-status/last-backup backup-status/last-restore-test
journalctl -u car-flip-tracker-backup -u car-flip-tracker-restore-test -n 50
```

A run that fails ends its log with a line starting with `FAILED:`, and
`systemctl --failed` lists it.

## Restore a backup

List the backups:

```sh
scripts/restore.sh --list
```

Restore one into a separate database, `carflip_restore`, which the app does not use. Without an ID it
takes the latest. The live database is not touched:

```sh
scripts/restore.sh 1a2b3c4d
```

It prints how to look at that database and how to delete it.

To **replace the live database** with a backup, add `--replace-live`. It asks you to type
`replace carflip` to confirm, takes a fresh backup of the live database first, then swaps the
databases and restarts the app. Changes made after the chosen backup are lost.

```sh
scripts/restore.sh 1a2b3c4d --replace-live
```

**On a new server**, after the old one died: follow steps 1 to 6, put your copy of `backup.env` in the
folder with `install -m 600`, then run `scripts/restore.sh --replace-live` and step 9's
`scripts/install-backup-timers.sh`.

Only the database is backed up. To also back up a folder, such as uploaded files, add it to
`backup_folders` in `scripts/backup-lib.sh`.

## Everyday use

**Update** to the latest version. Your data stays:

```sh
scripts/deploy.sh
```

**View logs** (Ctrl+C to leave). Old ones are deleted by themselves, at 30 MB per container:

```sh
docker compose logs -f --tail 100
```

**Stop** the app, and **start** it again. After a stop, it stays off even after a reboot:

```sh
docker compose stop
docker compose start
```

Never run `docker compose down -v`. It deletes the database.

**Take it off Tailscale.** This removes everything this server shares with `tailscale serve`. To bring
it back, repeat step 6:

```sh
sudo tailscale serve reset
```

**Free disk space** from old versions of the app. This removes unused, untagged images of everything on
the server, and no data:

```sh
docker image prune
```

## If something is wrong

| What you see | What to do |
| --- | --- |
| The page does not open on the phone | Check that Tailscale is connected on the phone, then run `tailscale status` and `tailscale serve status` on the server |
| The page opens, but logging in always fails | `APP_ORIGIN` must be exactly the address in the browser. Fix `.env` and run `scripts/deploy.sh` |
| `deploy.sh` says the app did not start | Read the api logs it printed above the error |
| `deploy.sh` says the backup failed | Read the messages above it, fix the problem and run `scripts/deploy.sh` again. The running version was not touched |
| A backup or restore test failed | Run `journalctl -u car-flip-tracker-backup -u car-flip-tracker-restore-test -n 100` and read the lines above `FAILED:` |
| A backup waits for another one | Only one runs at a time. `systemctl list-timers 'car-flip-tracker-*'` shows when the timers run |
| Forgot the password | See "Reset the password" in the [README](../README.md#reset-the-password) |
