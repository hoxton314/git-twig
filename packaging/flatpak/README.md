# Flatpak

`dev.hoxton.Twig.yml` packages Twig for Flatpak on the GNOME 51 runtime (it
provides WebKitGTK 4.1; keep it on a runtime Flathub still supports). It repackages
the release `.deb` built from this repository, plus a git built from source (the
runtime has none).

`.github/workflows/flatpak.yml` builds it for x86_64 and aarch64, installs the bundle
and starts Twig in it. It runs on every PR that touches packaging and in the release,
which gets `Twig_<version>_<arch>.flatpak`.

The app ID is `dev.hoxton.Twig`. Inside the Flatpak it also replaces the Tauri
identifier `dev.twig.app` (`src-tauri/src/lib.rs`): the sandbox lets an app claim only
D-Bus names below its own ID, and a second launch finds the running Twig through one.

## Install a release

```sh
flatpak install ./Twig_<version>_x86_64.flatpak
flatpak run dev.hoxton.Twig
```

The runtime comes from Flathub. A bundle doesn't update by itself: Twig says when a new
version is out and links to it (`TWIG_UPDATES=notify` in the manifest), and you install it
the same way.

## Build locally

```sh
# 1. Build the .deb
npx tauri build --bundles deb
cp src-tauri/target/release/bundle/deb/*.deb packaging/flatpak/twig.deb

# 2. Build and install the Flatpak (needs flatpak-builder and the Flathub remote)
flatpak install --user flathub org.gnome.Platform//51 org.gnome.Sdk//51
flatpak-builder --user --install --force-clean build-dir packaging/flatpak/dev.hoxton.Twig.yml
flatpak run dev.hoxton.Twig
```

## Sandbox permissions

| Permission | Why |
| --- | --- |
| `--filesystem=home`, `/media`, `/run/media` | Repositories can be anywhere; a Git client can't work through the file chooser portal |
| `--share=network` | fetch / push / clone and the GitHub / GitLab / Gitea APIs |
| `--socket=ssh-auth` | SSH remotes through your ssh-agent |
| `--talk-name=org.freedesktop.secrets` | Tokens are stored in the OS keyring |
| `--talk-name=org.freedesktop.Notifications` | New-commit and CI notifications |
| Wayland / X11 / DRI | Display and GPU |

### Inside the sandbox

- **git** is bundled and reads your host configuration (`~/.gitconfig`,
  `~/.config/git/config`, `~/.config/git/ignore`): a small wrapper undoes Flatpak's
  `XDG_CONFIG_HOME` redirect for git only.
- **Credentials:** GitHub, GitLab and Gitea tokens come from Twig's keyring. For other
  HTTPS hosts, `credential.helper=libsecret` works (the helper is bundled); helpers
  installed on the host (`gh`, Git Credential Manager, …) aren't available.
- **Open in terminal / editor** start programs inside the sandbox, which has no host
  terminal or editor. To use host ones, allow `--talk-name=org.freedesktop.Flatpak`
  (e.g. with Flatseal; this grants access to run host commands) and set the commands in
  Settings > Editor & Diff to `flatpak-spawn --host code {path}` /
  `flatpak-spawn --host gnome-terminal --working-directory={path}`.

Commit signing with GPG uses the sandbox's own `gpg`; to sign with your host keys, add
`--filesystem=xdg-run/gnupg:ro` (e.g. with Flatseal). SSH signing works through the agent.

## Every release

Add a `<release>` entry to `dev.hoxton.Twig.metainfo.xml`
(`src/lib/guards/release.test.ts` fails without it), and point the screenshot links to a
tag with current screenshots. Check the file with
`appstreamcli validate --no-net packaging/flatpak/dev.hoxton.Twig.metainfo.xml`.

## Flathub

Twig isn't on Flathub yet. What its rules
(<https://docs.flathub.org/docs/for-app-authors/requirements>) mean here:

- **The manifest must be written by hand.** Flathub accepts no AI-generated or AI-assisted
  manifest, so the one in this directory can't be submitted or copied from. The same goes
  for the text of the submission pull request and the replies in it.
- **AI-generated parts have to be disclosed** in the submission: code, documentation and
  packaging files such as the metainfo, with the approximate extent. Reviewers may reject an
  app because of it.
- It must build **from source and offline** (cargo and npm sources through
  `flatpak-builder-tools`), not from the `.deb`.
- The ID can't be changed after the submission, and `dev.hoxton.Twig` needs `hoxton.dev`
  to answer over HTTPS. The app is verified with a token in a DNS record or in
  `https://hoxton.dev/.well-known/org.flathub.VerifiedApps.txt`.

`dev.hoxton.Twig.desktop`, `dev.hoxton.Twig.metainfo.xml` and the icon are upstream files
a manifest can install from here.
