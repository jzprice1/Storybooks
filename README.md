# Storybooks

Record a book, drop the file into the admin page, print the QR sticker. Each book gets a
permanent page (`yourdomain.com/b/k7q2m/`) with a big play button, so the sticker never
has to change even if you move the audio later.

```
index.html          public landing page (does not list books)
books.json          the library (the admin page edits this for you)
b/<id>/index.html   one player page per book (generated)
audio/<id>.m4a      the recordings
admin/              the admin page (needs your GitHub token to do anything)
```

## One-time setup

1. **Create the repo.** New GitHub repo (for example `storybooks`), public, then upload
   everything in this folder (drag the files into the repo's "uploading an existing file"
   page, or `git push`). Keep the `.nojekyll` file.
2. **Turn on Pages.** Repo → Settings → Pages → Deploy from a branch → `main` / `(root)`.
3. **Add your domain.** Same Pages screen → Custom domain. At your registrar add a `CNAME`
   record pointing your domain (or a subdomain such as `books.`) to `<username>.github.io`,
   then tick *Enforce HTTPS*. Do this **before printing any stickers.** The domain is the
   one thing that has to stay yours forever.
4. **Make a token.** GitHub → Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate. Repository access: *Only select repositories* → this
   repo. Permissions → Repository → **Contents: Read and write**. Copy the token.
5. **Open the admin page** at `https://yourdomain.com/admin/`, open *GitHub connection*,
   fill in your username, repo and token, and press *Save & test connection*. The token is
   stored only in that browser.

## Adding a book

Choose or drop one or more audio files, check the titles (and who read them), press
**Publish**. One commit adds the audio and the page; Pages is live in a minute or two. Use
**QR code** on a book for a PNG/SVG, or **Print stickers** for a sheet.

Per book you can also **Edit** the title, **Replace audio** (a re-recording keeps the same
sticker), or **Delete**.

## Good to know

- **Audio format:** MP3 or M4A, voice only (64 to 96 kbps mono is plenty). iPhone Voice
  Memos (.m4a) work as they are. Limit in this tool: 60 MB per file.
- **Space:** a Pages site is meant to stay under about 1 GB, so roughly 150 ten-minute
  books. If you outgrow it, upload the audio to something like Cloudflare R2, put each full
  audio URL in the `audio` field of that book in `books.json`, then press **Rebuild pages**.
  Stickers keep working because they only know the page address.
- **Privacy:** on a free account the repo and site are public. Links use random IDs and
  the site asks search engines not to index it, but anyone with a link (or who browses the
  repo) can listen. For truly private recordings use a private repo on a paid GitHub plan
  or put the audio behind Cloudflare Access.
- **Changing domain later:** stickers already printed keep the old address, so keep the old
  domain alive (or redirecting). New stickers pick up the new address from the admin page.
- **Backup:** `git clone` the repo to your old tower now and then. That is a full copy of
  every recording.
