# Deploying releases to Atlas

The `Deploy release` GitHub Actions workflow builds Glowflight as a static
export and synchronizes the generated `out/` directory to
`/srv/glowflight` on Atlas. It runs whenever a GitHub release is published and
can also be started manually from the Actions tab.

Glowflight remains a static Nginx site. The deployment does not start a Node.js
process and does not use port 3000.

## 1. Create a deployment account on Atlas

Run these commands on Atlas:

```bash
sudo adduser --disabled-password --gecos "" glowflight-deploy
sudo passwd -l glowflight-deploy
sudo usermod --shell /bin/dash glowflight-deploy
sudo chown -R glowflight-deploy:www-data /srv/glowflight
sudo chmod -R u=rwX,g=rX,o=rX /srv/glowflight
sudo install -d -o glowflight-deploy -g glowflight-deploy -m 0700 \
  /home/glowflight-deploy/.ssh
command -v rrsync
```

The last command should print `/usr/bin/rrsync`. This account owns only the
deployed site directory and does not need sudo. Its `dash` shell avoids the
login-script behavior that the `rrsync` documentation warns about for Bash.

## 2. Create a dedicated SSH key

Generate the key on your Mac. Do not add a passphrase because GitHub Actions
cannot answer an interactive prompt:

```bash
ssh-keygen -t ed25519 -N "" -C "glowflight-github-actions" \
  -f ~/.ssh/glowflight-atlas-deploy
```

Copy the public half to Atlas using your existing account:

```bash
scp ~/.ssh/glowflight-atlas-deploy.pub \
  austin@atlas.austindurham.com:/tmp/glowflight-atlas-deploy.pub
```

Then install it while logged into Atlas. The forced `rrsync` command confines
this key to write-only synchronization inside `/srv/glowflight`; `restrict`
also disables port, agent, and X11 forwarding, PTY allocation, and user SSH
startup scripts:

```bash
sed 's|^|restrict,command="/usr/bin/rrsync -wo /srv/glowflight" |' \
  /tmp/glowflight-atlas-deploy.pub | \
  sudo tee /home/glowflight-deploy/.ssh/authorized_keys >/dev/null
sudo chown glowflight-deploy:glowflight-deploy \
  /home/glowflight-deploy/.ssh/authorized_keys
sudo chmod 0600 /home/glowflight-deploy/.ssh/authorized_keys
rm /tmp/glowflight-atlas-deploy.pub
```

The private key must never be committed. After GitHub is configured and a test
deployment succeeds, remove the local private-key file or store it in your
password manager.

## 3. Record Atlas's SSH host key

On Atlas, create a `known_hosts` entry directly from its public ED25519 host
key:

```bash
awk 'NR == 1 { print "atlas.austindurham.com", $1, $2 }' \
  /etc/ssh/ssh_host_ed25519_key.pub > \
  /tmp/glowflight-atlas-known-hosts
chmod 0600 /tmp/glowflight-atlas-known-hosts
```

Copy it to the Mac over your existing trusted SSH connection, then remove the
temporary server copy:

```bash
scp austin@atlas.austindurham.com:/tmp/glowflight-atlas-known-hosts \
  /tmp/glowflight-atlas-known-hosts
ssh austin@atlas.austindurham.com \
  'rm /tmp/glowflight-atlas-known-hosts'
```

Recording the key directly on Atlas avoids blindly trusting a key discovered
over the network.

Confirm that a dry-run transfer is accepted before configuring GitHub. It does
not write to the live site and uses the host key copied from Atlas:

```bash
DEPLOY_TEST_DIR="$(mktemp -d)"
printf '%s\n' "Glowflight deployment probe" > "$DEPLOY_TEST_DIR/probe.txt"
rsync --archive --dry-run --itemize-changes \
  -e "ssh -i ~/.ssh/glowflight-atlas-deploy -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/tmp/glowflight-atlas-known-hosts" \
  "$DEPLOY_TEST_DIR/" \
  glowflight-deploy@atlas.austindurham.com:./
rm "$DEPLOY_TEST_DIR/probe.txt"
rmdir "$DEPLOY_TEST_DIR"
```

## 4. Configure the GitHub production environment

With GitHub CLI authenticated on the Mac, create a `production` environment
that accepts deployments only from `main` and `v*` tags:

```bash
REPOSITORY="durhamaustin9/Glowflight"
gh auth status
gh api --method PUT "repos/$REPOSITORY/environments/production" \
  -F wait_timer=0 \
  -F 'deployment_branch_policy[protected_branches]=false' \
  -F 'deployment_branch_policy[custom_branch_policies]=true'
gh api --method POST \
  "repos/$REPOSITORY/environments/production/deployment-branch-policies" \
  -f name='main' -f type='branch'
gh api --method POST \
  "repos/$REPOSITORY/environments/production/deployment-branch-policies" \
  -f name='v*' -f type='tag'
```

Add the environment variables:

```bash
gh variable set ATLAS_HOST --env production --repo "$REPOSITORY" \
  --body 'atlas.austindurham.com'
gh variable set ATLAS_USER --env production --repo "$REPOSITORY" \
  --body 'glowflight-deploy'
```

Add the environment secrets by reading them from files so their values do not
appear in shell history:

```bash
gh secret set ATLAS_SSH_PRIVATE_KEY --env production \
  --repo "$REPOSITORY" < ~/.ssh/glowflight-atlas-deploy
gh secret set ATLAS_SSH_KNOWN_HOSTS --env production \
  --repo "$REPOSITORY" < /tmp/glowflight-atlas-known-hosts
rm /tmp/glowflight-atlas-known-hosts
```

Confirm the names exist. GitHub never prints secret values here:

```bash
gh variable list --env production --repo "$REPOSITORY"
gh secret list --env production --repo "$REPOSITORY"
gh api \
  "repos/$REPOSITORY/environments/production/deployment-branch-policies" \
  --jq '.branch_policies[] | [.type, .name] | @tsv'
```

You can optionally require an approval reviewer on the `production`
environment. In that case, publishing a release creates the deployment, and
GitHub waits for approval before connecting to Atlas.

## 5. Publish a release

Create a version tag from the commit you want to deploy, then publish a GitHub
release for that tag. The workflow checks out that exact tag, runs all quality
checks, builds the static export, deploys it, and verifies the public HTTPS URL.

For the first deployment, use **Actions → Deploy release → Run workflow** if
you want to test the connection before publishing a release.

## Updating the site later

Every published release follows the same path. Atlas does not need to pull the
repository or run `npm ci`; GitHub sends only the built static files. Nginx does
not need to be reloaded when the site contents change.
