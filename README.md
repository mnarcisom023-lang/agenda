# Agenda

Agenda personal (PWA): calendario día/semana/mes, lista de eventos compacta por fecha, tipo o calendario, eventos diarios con registro de días cumplidos y editor de calendarios con grupos.
Datos sincronizados con Firebase (Auth + Firestore). Código fuente en `src/`; `app.js` se genera con:

Al publicar, sube a la vez el número de `C` en `sw.js` y el de `app.js?v=` en `index.html` y `src/index.html`.

    cp src/app.src.js src/_entry.js && npx esbuild src/_entry.js --bundle --format=esm --minify --target=es2020,safari15 --outfile=app.js
