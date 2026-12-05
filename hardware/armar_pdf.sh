#!/bin/sh
# Arma hardware/riego-<variante>/riego-<variante>.pdf con dos páginas:
#   1. la lámina ilustrada (lamina/lamina.py -> SVG -> PDF con Inkscape)
#   2. el esquema eléctrico de KiCad (kicad-cli)
# y una tercera mientras haya un armado de prueba en curso:
#   3. prueba/armado-prueba.html (-> PDF con Chrome headless)
# No regenera los .kicad_sch: eso lo hace gen_esquemas.py, aparte.
set -e
cd "$(dirname "$0")"
python3 lamina/lamina.py >/dev/null
prueba=""
if [ -f prueba/armado-prueba.html ]; then
  ptmp=$(mktemp -d)
  google-chrome --headless --disable-gpu --no-pdf-header-footer \
    --print-to-pdf="$ptmp/3-prueba.pdf" "file://$PWD/prueba/armado-prueba.html" >/dev/null 2>&1
  prueba="$ptmp/3-prueba.pdf"
fi
for v in nodemcu c3; do
  d="riego-$v"
  tmp=$(mktemp -d)
  inkscape "$d/$d-lamina.svg" --export-type=pdf \
    --export-filename="$tmp/1-lamina.pdf" >/dev/null 2>&1
  kicad-cli sch export pdf "$d/$d.kicad_sch" -o "$tmp/2-esquema.pdf" >/dev/null
  pdfunite "$tmp/1-lamina.pdf" "$tmp/2-esquema.pdf" $prueba "$d/$d.pdf"
  rm -rf "${tmp:?}"
  echo "$d/$d.pdf"
done
[ -n "$prueba" ] && rm -rf "${ptmp:?}"
exit 0
