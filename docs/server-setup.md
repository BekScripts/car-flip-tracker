# Install on the home server

Puts the app on a home Linux server and opens it on your phone from anywhere, over HTTPS, through
[Tailscale](https://tailscale.com/docs) only. The app joins your tailnet as its own machine, with its
own address, and opens no port on the server. Nothing is opened to the home network or the internet.

Already running it through the server's own `tailscale serve`? See
[Move an existing install](#move-an-existing-install-to-its-own-machine).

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
docker version --format '{{.Server.Version}}'   # must be 29.0.0 or newer
docker compose version                          # must be 2.24.4 or newer
```

Before 29.0.0, Docker could start `web` too early after a reboot and then give up on it, so the app
stayed down until the next deploy, which is why `scripts/deploy.sh` refuses an older Docker.

## 2. Set up Tailscale

The app runs its own Tailscale in a container, so the server itself does not need Tailscale for it.
Installing it on the server as well ([docs](https://tailscale.com/docs/install/linux)) is still handy
to reach the server from elsewhere.

**Pick a neutral name for the app's machine first**, such as `homebox`. HTTPS certificates are listed
in public logs, so anyone can see the machine name and the tailnet name. Do not use your name, your
address or anything about cars.

In the [admin console](https://console.tailscale.com/admin), in a browser:

1. [**DNS**](https://console.tailscale.com/admin/dns): check that **MagicDNS** is on
   ([docs](https://tailscale.com/kb/1081/magicdns)).
2. On the same page, under **HTTPS Certificates**, choose **Enable HTTPS**
   ([docs](https://tailscale.com/kb/1153/enabling-https)).
3. [**Settings**, **Keys**](https://console.tailscale.com/admin/settings/keys): choose **Generate auth
   key** ([docs](https://tailscale.com/kb/1085/auth-keys)). Leave **Reusable** off, so the key works
   only once, and leave **Ephemeral** off, or the machine would be removed whenever it goes offline.
   If your tailnet asks to approve new devices, turn on **Pre-approved**. Copy the key, which starts
   with `tskey-auth-`. It is shown only once. Treat it like a password until it is used.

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

In the editor, with your own machine name, tailnet and key:

```sh
APP_ORIGIN=https://homebox.yak-bebop.ts.net
COMPOSE_FILE=docker-compose.yml:docker-compose.tailscale.yml
TS_HOSTNAME=homebox
TS_AUTHKEY=tskey-auth-...
```

- `APP_ORIGIN` is the address from step 2, with no slash at the end.
- `COMPOSE_FILE` is already there with a `#` in front. Remove the `#`. It adds the Tailscale container
  to every `docker compose` command run in this folder.
- `WEB_PORT` is not used: the app publishes no port on the server.

Do not change `POSTGRES_PASSWORD` after the first start. Postgres would keep the old one.

## 5. Start the app

```sh
scripts/deploy.sh
```

The first run takes a few minutes. It ends with `Deployed` and the commit, then
`Tailscale machine connected:` and the app's address. If it stops with an error, fix what it says and
run it again. If it warns that the machine is not connected, the Tailscale messages below the warning
say why. A refused key means it was used before or has expired: create a new one as in step 2.

Then, in the [admin console](https://console.tailscale.com/admin/machines):

1. **Machines**: find the app's machine. Open the menu at the end of its row and choose **Disable key
   expiry**, or it drops off Tailscale after some months
   ([docs](https://tailscale.com/kb/1028/key-expiry)). Leave key expiry on for your phone, which is
   easier to lose.
2. Check that the machine has the name you picked. If it is taken, Tailscale adds a number, like
   `homebox-1`. Then set `APP_ORIGIN` to that address and run `scripts/deploy.sh` again.

The key is not needed anymore. Remove it from `.env`:

```sh
sed -i "s/^TS_AUTHKEY=.*/TS_AUTHKEY=/" .env
```

The machine keeps its identity in the Docker volume `car-flip-tracker-tailscale-state`, so restarts
and updates keep the same machine and address. Never delete that volume. Without it, the app needs a
new key and may get a different address.

Create your user. It asks for a password of at least 12 characters:

```sh
docker compose exec api python -m app.cli create-user you@example.com
```

## 6. Check that Funnel is off

`tailscale/serve.json` serves the app over HTTPS on port 443 to your own devices, and keeps Funnel,
which would make it public, off ([docs](https://tailscale.com/docs/reference/tailscale-cli/funnel)):

```sh
docker compose exec tailscale tailscale serve status
docker compose exec tailscale tailscale funnel status
```

The first must show your `https://` address with `proxy http://127.0.0.1:80`. Neither may say
`Funnel on` anywhere. If one does, run `docker compose exec tailscale tailscale funnel reset`, then
`docker compose restart tailscale`, and check again.

## 7. Check it

1. **From anywhere:** on the phone, turn Wi-Fi off, connect Tailscale, open the address and log in.
   The very first time can be slow while the certificate is made.
2. **Not from outside:** turn Tailscale off on the phone and reload. The page must not open, both with
   Wi-Fi off and on your home Wi-Fi.
3. **Not from the home network:** run `docker compose ps`. The `PORTS` column must be empty for every
   container. Run `hostname -I` on the server to see its addresses. On a device on the home Wi-Fi
   without Tailscale, open `http://<first address>:8080`. It must not open.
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

Every night the server backs up the database and all photos and PDFs with
[restic](https://restic.readthedocs.io/), encrypts them before they leave the house, and sends them to a
storage bucket outside the house. Any storage that speaks the S3 protocol works, such as Backblaze B2,
Cloudflare R2, Wasabi or Amazon S3, so you can switch provider later.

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
and fill in the access key. The folder is needed: the proof below uses one of its own beside it.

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
  the stored backups are intact. So a photo or PDF that you delete in the app stays in old backups for
  up to 12 months.
- **Restore test** every Sunday at 05:00. It reads back a tenth of the stored data to find damage,
  restores the latest backup into a separate database, checks that the migrations and the data match
  the backup, and that every photo and PDF is there and unchanged, then deletes all of it again.

If the server was off at that time, they run as soon as it is back on. Only one backup, restore or
restore test runs at a time; the next one waits.

`scripts/deploy.sh` also backs up before every update, since an update can change the database. It
refuses to update until a backup and a restore test have worked, and when the last restore test is
older than 14 days. `scripts/backup.sh` and `scripts/restore-test.sh` can both run before the update,
on the version that is running.

**Check** when the last good backup and restore test ran, and see the logs of the last runs:

```sh
cat backup-status/last-backup backup-status/last-restore-test
journalctl -u car-flip-tracker-backup -u car-flip-tracker-restore-test -n 50
```

A run that fails ends its log with a line starting with `FAILED:`, and
`systemctl --failed` lists it.

### Photos and PDFs

The app takes no photos and PDFs until this server has proven that it can bring them back. Once the
backup and the restore test above have worked, run:

```sh
scripts/files-release-check.sh
```

It takes some minutes. It never touches the app, its data or its backups: it starts a separate copy of
the app with a made-up car, receipt and photos, backs that up to a folder of its own beside your backups
(with `-files-proof` behind the name), deletes it, restores it and compares every byte. Then it removes
the copy. Only when all of that worked can you add photos and PDFs in the app.

- One of the photos is very large, to see that the server has enough free memory for it. If not, it
  says so.
- If it fails or is stopped, adding stays off. Fix what it says and run it again. That also removes
  what a stopped run left behind.
- What it prints can be shared. The full output in `.files-proof.log` cannot: it can name your storage
  and your server.
- A few small files always stay in its storage folder. If it keeps failing there, delete the folder that
  ends with `-files-proof` at your provider, and nothing else.

## Restore a backup

List the backups:

```sh
scripts/restore.sh --list
```

Restore one into a separate database, `carflip_restore`, which the app does not use. Without an ID it
takes the latest. It also checks every photo and PDF in the backup. The live database, photos and PDFs
are not touched:

```sh
scripts/restore.sh 1a2b3c4d
```

It prints how to look at that database and how to delete it.

To **replace the live database** with a backup, add `--replace-live`. Changes made after the chosen
backup are lost:

```sh
scripts/restore.sh 1a2b3c4d --replace-live
```

It asks you to type `replace carflip` to confirm. Then it stops the app, takes a fresh backup, brings
back the photos and PDFs of the chosen backup that are missing or damaged, swaps the databases and starts
the app again. It needs free space on the disk for two copies of the photos and PDFs, and 2 GB more. If
anything fails before the swap, the app starts again as it was. After the swap, the old database is only
deleted once the app works, and the script prints how to go back to it.

If the power goes off meanwhile, run the same command again, **with the ID of the backup you chose**.
Without an ID it could take the backup from just before the restore, which is now the latest. It either
starts over, or says that the old database is still there and what to do with it.

**When all photos and PDFs are gone** but the database is not, backups fail, no old backup is removed,
and updates are refused. The database is still saved each time, with the tag `files-missing` in the list.
Those are only used when you name them. To get everything back, run
`scripts/restore.sh --replace-live`, which takes the latest backup that has the files.

**On a new server**, after the old one died: follow steps 1 to 6, put your copy of `backup.env` in the
folder with `install -m 600`, then run `scripts/restore.sh --replace-live`, which also brings back the
photos and PDFs, and step 9 from `scripts/backup.sh` on. Adding photos and PDFs stays off until the proof
of step 9 has worked on the new server too.

To also back up another folder of the server, add it to `backup_folders` in `scripts/backup-lib.sh`.
`scripts/restore.sh` does not restore that one.

## Move an existing install to its own machine

For an install that still uses the server's own `tailscale serve` on port 8080. The app gets a new
address, so it has to be added to the phone's home screen again.

Set up backups first (step 9). When there is a newer version, step 3 is refused without them.

1. Create a one-time auth key, as in step 2, and pick a neutral name for the app's machine that is
   not the server's.
2. In `.env`, set `APP_ORIGIN`, `COMPOSE_FILE`, `TS_HOSTNAME` and `TS_AUTHKEY` as in step 4. If
   `.env` has no `COMPOSE_FILE` line yet, add it.
3. Run `scripts/deploy.sh`. It must end with `Tailscale machine connected:` and the new address. The
   old address stops working now, because the app no longer publishes port 8080.
4. Disable key expiry for the new machine and remove the key from `.env`, as in step 5.
5. Check that Funnel is off, as in step 6.
6. On the phone, open the new address and log in. Delete the old home screen icon and add the new
   address as in step 8.
7. Only once that works, stop the server's own Tailscale from serving the old address:

   ```sh
   sudo tailscale serve --https=443 off
   tailscale serve status
   ```

**To go back** to the server's own `tailscale serve`: in `.env`, put a `#` in front of
`COMPOSE_FILE` and set `APP_ORIGIN` to the old address. Then:

```sh
scripts/deploy.sh
sudo tailscale serve --bg 8080
```

Add the old address to the home screen again. The app's machine stays in the admin console as
offline, and its volume keeps its identity, so switching back later needs no new key. Remove the
machine there if you will not use it again.

## Everyday use

**Update** to the latest version. Your data stays:

```sh
scripts/deploy.sh
```

It only updates with working backups (step 9), and takes one first. Do not enter anything in the app
until it says `Deployed`: that would not be in the backup. If it stops with an error, fix what it says
and run it again. Do not use `docker compose up` instead, which could start a half-finished update.

After a change in `.env`, run it too. When there is no newer version, it applies the change without
asking for backups, but still takes one if `backup.env` is there.

**View logs** (Ctrl+C to leave). Old ones are deleted by themselves, at 30 MB per container:

```sh
docker compose logs -f --tail 100
```

**Stop** the app, and **start** it again. After a stop, it stays off even after a reboot:

```sh
docker compose stop
docker compose start
```

Never run `docker compose down -v`. It deletes the database, photos and PDFs.

**Take it off Tailscale** for a while, and bring it back. The app keeps running, but no device can
reach it:

```sh
docker compose stop tailscale
docker compose start tailscale
```

**Check Tailscale** in the app's container:

```sh
docker compose exec tailscale tailscale status
```

**Free disk space** from old versions of the app. This removes unused, untagged images of everything on
the server, and no data:

```sh
docker image prune
```

## What this does not protect against

- Programs on the server can still reach the containers through Docker's own network on the server,
  and anyone in the `docker` group controls every container. The setup keeps the app away from the
  home network and the internet, not from the server itself.
- Tailscale's access rules are one policy for the whole tailnet. By default, every device and user in
  your tailnet can reach the app's machine. Limiting that is done in the admin console's
  [access controls](https://tailscale.com/kb/1018/acls).
- On the tailnet, the app's machine answers on port 443 with HTTPS, and on port 80 with plain HTTP
  from nginx, where logging in does not work.

## If something is wrong

| What you see | What to do |
| --- | --- |
| The page does not open on the phone | Check that Tailscale is connected on the phone, then run `scripts/deploy.sh`. It says whether the app's machine is connected, and why not |
| The page opens, but logging in always fails | `APP_ORIGIN` must be exactly the address in the browser. Fix `.env` and run `scripts/deploy.sh` |
| `deploy.sh` says the app did not start | Read the api logs it printed above the error |
| `deploy.sh` says there is no update without a backup that was proven to restore | Run what it lists for each missing part, then `scripts/deploy.sh` again. See step 9. The running version was not touched |
| `deploy.sh` says the backup failed | Read the messages above it, fix the problem and run `scripts/deploy.sh` again. The new version was not built or started |
| A backup or restore test failed | Run `journalctl -u car-flip-tracker-backup -u car-flip-tracker-restore-test -n 100` and read the lines above `FAILED:` |
| A backup or an update says that none of the photos and PDFs are there | See "When all photos and PDFs are gone" in [Restore a backup](#restore-a-backup) |
| The app says that adding files is off | Run the proof in [Photos and PDFs](#photos-and-pdfs), after a backup and a restore test |
| A backup waits for another one | Only one runs at a time. `systemctl list-timers 'car-flip-tracker-*'` shows when the timers run |
| Forgot the password | See "Reset the password" in the [README](../README.md#reset-the-password) |
