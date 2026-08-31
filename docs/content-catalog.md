# Catálogo local de investigación

`content/source/ghosts.json` es la fuente única para fantasmas y evidencias.
La aplicación lo consume directamente en modo offline y conserva los campos
originales, incluido el marcado HTML de las entradas de wiki.

El archivo contiene 30 fantasmas y siete evidencias. Las imágenes y sonidos
referenciados por sus campos fueron descargados en `assets/ghosts/`.
`assets/ghosts/remote-asset-map.json` registra cada URL original, sus usos,
ruta local, MIME, tamaño y checksum.

Los mapas y las mecánicas se mantienen temporalmente en `content/source/maps.json`
y `content/source/mechanics.json`; se actualizarán en una etapa posterior.
