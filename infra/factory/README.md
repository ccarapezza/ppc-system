# Fábrica: alta de placas

Una placa sale de fábrica con el firmware grabado por USB y su configuración:
servidores, credencial MQTT propia y credencial de actualizaciones. El firmware
no trae servidores ni claves compilados: el mismo binario sirve para todas.

```bash
cp .env.example .env     # direcciones de los servidores
pio run -e ppc-board -t upload -t uploadfs --upload-port /dev/ttyUSB0
./board.py register --port /dev/ttyUSB0 --type board --name "Carpa 1"
```

`register` lee la MAC de la placa, la da de alta en hawkBit y en OpenRemote,
le crea una clave MQTT, se la graba por USB y espera a verla en línea
(unos 20 s). Repetirlo rota la credencial.

```bash
./board.py disable AABBCCDDEEFF   # robada o dada de baja: se desconecta en segundos
./board.py enable AABBCCDDEEFF
./board.py list
```

La clave de cada placa existe sólo en la placa; en el servidor queda su hash
(`ppc-backend/devices.json`). Por eso no se puede "recuperar": si hace falta,
se vuelve a dar de alta.
