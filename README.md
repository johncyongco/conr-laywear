# CONR: Laywear

Static site for CONR: Laywear, Expressions of Faith. Served at https://conr.brownbox.shop from the VPS (nginx behind Traefik).

To update the live site: push to `main`, then redeploy the `conr-laywear` Docker project on the VPS (it re-downloads this repo on start).

Sign-ups: `api/server.js` runs as the `conr-notify` container and keeps the list in `/opt/conr-notify` on the VPS. It needs `LIST_KEY` in the project environment. The private page is `list.html`.

Hidden collections: edit `HIDE` in `index.html`.
