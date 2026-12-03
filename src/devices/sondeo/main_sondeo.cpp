// Sondeo de placa: diagnóstico para una placa con ESP-12 de la que no se
// conocen los pines. No usa la nube ni configuración: arma su propia red Wi-Fi
// abierta "PPC-SONDEO" y muestra en http://192.168.4.1
//  - el bus I²C (SDA GPIO4, SCL GPIO5): qué direcciones responden;
//  - en qué GPIO hay una sonda DS18B20 (1-Wire) o un DHT22, con su lectura;
//  - el nivel de cada GPIO, para saber a qué GPIO va el pin de un conector:
//    tocándolo a GND con una resistencia de 1 kΩ en serie, la fila de ese GPIO
//    marca el cambio (GPIO15 y GPIO16 tienen pull-down: se tocan a 3,3 V);
//  - un botón de pulso por GPIO (1 s en alto y 1 s en bajo) para encontrar el
//    relé de la placa por el clic;
//  - si hay un PCF8574, un botón por salida para probar una placa de relés.
// Lo mismo sale por el puerto serie, a 115200 (sólo TX: el RX queda como GPIO3).
#include <Arduino.h>
#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <Wire.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <DHT.h>

#define I2C_SDA 4
#define I2C_SCL 5
static const char AP_NAME[] = "PPC-SONDEO";

enum { KIND_NONE, KIND_DS18B20, KIND_DHT22 };

struct Probe {
    uint8_t gpio;
    const char* note;
    bool pullDown;       // tiene pull-down: se identifica tocándolo a 3,3 V
    int level;           // último nivel leído (-1: todavía no)
    uint32_t changedAt;  // millis() del último cambio (0: nunca)
    uint32_t quietUntil; // no contar cambios hasta acá (después de sondearlo)
    uint8_t kind;
    uint8_t misses;      // sondeos seguidos sin respuesta del sensor hallado
    uint8_t count;       // sondas en el bus 1-Wire
    float temp, hum;
};

// GPIO4 y GPIO5 son el I²C, GPIO1 el TX del log y GPIO6-11 la flash
static Probe pins[] = {
    {0,  "arranque: alto al encender", false},
    {2,  "arranque: alto al encender", false},
    {3,  "RX del puerto serie", false},
    {12, "", false},
    {13, "", false},
    {14, "", false},
    {15, "arranque: bajo al encender", true},
    {16, "", true},
};
static const size_t PIN_COUNT = sizeof(pins) / sizeof(pins[0]);

static ESP8266WebServer server(80);
static uint8_t i2cFound[16];
static uint8_t i2cCount = 0;
static int pcfAddr = -1;
static uint8_t pcfState = 0xFF;  // bit en 0 = entrada de la placa de relés activa
static int busyGpio = -1;        // GPIO que se está pulsando

static void idle(const Probe& p) {
    if (p.gpio == 16) pinMode(16, INPUT_PULLDOWN_16);
    else pinMode(p.gpio, INPUT_PULLUP);
}

static const char* kindName(uint8_t kind) {
    return kind == KIND_DS18B20 ? "DS18B20" : kind == KIND_DHT22 ? "DHT22" : "";
}

static void sampleLevels() {
    uint32_t now = millis();
    for (auto& p : pins) {
        if (p.gpio == busyGpio) continue;
        int lv = digitalRead(p.gpio);
        if (lv == p.level) continue;
        if (p.level >= 0 && (int32_t)(now - p.quietUntil) >= 0) {
            p.changedAt = now | 1;
            Serial.printf("GPIO%u: %s\n", p.gpio, lv ? "alto" : "bajo");
        }
        p.level = lv;
    }
}

static void probeSensors(Probe& p) {
    if (p.gpio == 16) return;  // GPIO16 no sirve para 1-Wire ni para el DHT
    uint8_t kind = KIND_NONE, count = 0;
    float t = NAN, h = NAN;
    {
        OneWire ow(p.gpio);
        // El constructor deja el pin sin pull-up: con el interno alcanza para
        // encontrar una sonda aunque a la placa le falte la resistencia
        pinMode(p.gpio, INPUT_PULLUP);
        if (ow.reset()) {
            DallasTemperature ds(&ow);
            ds.begin();
            count = ds.getDeviceCount();
            if (count) {
                ds.requestTemperatures();
                t = ds.getTempCByIndex(0);
                kind = KIND_DS18B20;
            }
        }
    }
    if (kind == KIND_NONE) {
        DHT dht(p.gpio, DHT22);
        dht.begin();
        h = dht.readHumidity();
        t = dht.readTemperature();
        if (!isnan(h) && !isnan(t)) kind = KIND_DHT22;
    }
    idle(p);
    p.quietUntil = millis() + 200;

    if (kind != KIND_NONE) {
        if (p.kind != kind) Serial.printf("GPIO%u: %s encontrado\n", p.gpio, kindName(kind));
        p.kind = kind;
        p.count = count;
        p.temp = t;
        p.hum = h;
        p.misses = 0;
    } else if (p.kind != KIND_NONE && ++p.misses >= 3) {
        Serial.printf("GPIO%u: el %s dejó de responder\n", p.gpio, kindName(p.kind));
        p.kind = KIND_NONE;
    }
}

static bool isPcf(uint8_t a) {
    return (a >= 0x20 && a <= 0x27) || (a >= 0x38 && a <= 0x3F);
}

static void scanI2C() {
    uint8_t list[sizeof(i2cFound)];
    uint8_t n = 0;
    int pcf = -1;
    for (uint8_t a = 0x08; a < 0x78; a++) {
        Wire.beginTransmission(a);
        if (Wire.endTransmission() != 0) continue;
        if (n < sizeof(list)) list[n++] = a;
        if (pcf < 0 && isPcf(a)) pcf = a;
    }
    if (n != i2cCount || memcmp(list, i2cFound, n) != 0) {
        Serial.print("I2C:");
        if (!n) Serial.print(" nadie responde");
        for (uint8_t i = 0; i < n; i++) Serial.printf(" 0x%02X", list[i]);
        Serial.println();
    }
    memcpy(i2cFound, list, n);
    i2cCount = n;
    if (pcf != pcfAddr) {
        pcfAddr = pcf;
        pcfState = 0xFF;  // todas las entradas en alto: placa de relés apagada
        if (pcf >= 0) {
            Wire.beginTransmission(pcf);
            Wire.write(pcfState);
            Wire.endTransmission();
        }
    }
}

static String stateJson() {
    String s;
    s.reserve(1400);
    s += F("{\"up\":");
    s += millis() / 1000;
    s += F(",\"i2c\":[");
    for (uint8_t i = 0; i < i2cCount; i++) {
        if (i) s += ',';
        s += i2cFound[i];
    }
    s += F("],\"pcf\":");
    s += pcfAddr;
    s += F(",\"pcfState\":");
    s += pcfState;
    s += F(",\"busy\":");
    s += busyGpio;
    s += F(",\"pins\":[");
    uint32_t now = millis();
    for (size_t i = 0; i < PIN_COUNT; i++) {
        const Probe& p = pins[i];
        if (i) s += ',';
        s += F("{\"g\":");
        s += p.gpio;
        s += F(",\"note\":\"");
        s += p.note;
        s += F("\",\"pd\":");
        s += p.pullDown ? F("true") : F("false");
        s += F(",\"lv\":");
        s += p.level;
        s += F(",\"ago\":");
        s += p.changedAt ? (long)((now - p.changedAt) / 1000) : -1L;
        s += F(",\"kind\":\"");
        s += kindName(p.kind);
        s += F("\",\"n\":");
        s += p.count;
        s += F(",\"t\":");
        s += (p.kind && !isnan(p.temp)) ? String(p.temp, 1) : String("null");
        s += F(",\"h\":");
        s += (p.kind == KIND_DHT22 && !isnan(p.hum)) ? String(p.hum, 0) : String("null");
        s += '}';
    }
    s += F("]}");
    return s;
}

static const char PAGE[] PROGMEM = R"HTML(<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sondeo de placa</title>
<style>
body{font-family:system-ui,sans-serif;margin:0 auto;padding:16px;background:#f6f4ee;color:#222;max-width:720px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:22px 0 6px}
p{margin:4px 0;font-size:14px;color:#555}small{color:#777}
table{border-collapse:collapse;width:100%;font-size:15px;background:#fff}
td{border-bottom:1px solid #ddd;padding:7px 6px;vertical-align:middle}
button{font:inherit;padding:7px 10px;border:1px solid #888;border-radius:6px;background:#fff}
button.on{background:#2d7a3a;color:#fff;border-color:#2d7a3a}
button:disabled{opacity:.45}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:6px}
.bajo{color:#b33;font-weight:600}.hallado{color:#2d7a3a;font-weight:600}
tr.recien{background:#fff0a8}ul{margin:4px 0;padding-left:20px}
</style></head><body>
<h1>Sondeo de placa</h1><p id="up">Conectando…</p>
<h2>Bus I²C <small>(SDA GPIO4 · SCL GPIO5)</small></h2><div id="i2c"></div>
<h2>Placa de relés por el PCF8574</h2><div id="pcf"></div>
<h2>GPIO</h2>
<p>¿A qué GPIO va un pin de un conector? Tocalo 2 segundos con un cable que tenga una resistencia de
1 kΩ en serie y la otra punta a GND (a 3,3 V en GPIO15 y GPIO16): su fila se pinta de amarillo.</p>
<p>¿Cuál maneja el relé de la placa? «Pulso» lo pone 1 s en alto y 1 s en bajo: el que hace clic.</p>
<table><tbody id="pins"></tbody></table>
<script>
const $=id=>document.getElementById(id);
const hex=a=>'0x'+a.toString(16).toUpperCase().padStart(2,'0');
function name(a){
  if(a>=0x20&&a<=0x27)return'PCF8574 (expansor)';
  if(a>=0x38&&a<=0x3f)return'PCF8574A (expansor)';
  if(a==0x68)return'DS1307 (reloj)';
  if(a>=0x50&&a<=0x57)return'memoria EEPROM';
  if(a==0x3c||a==0x3d)return'pantalla OLED';
  return'desconocido';
}
let s=null,sending=false;
async function post(url){
  sending=true;render();
  try{const r=await fetch(url,{method:'POST'});if(!r.ok)alert(await r.text());}
  catch(e){alert('Sin conexión con la placa');}
  sending=false;refresh();
}
function render(){
  if(!s)return;
  const locked=sending||s.busy>=0;
  $('up').textContent='Encendida hace '+s.up+' s';
  $('i2c').innerHTML=s.i2c.length
    ?'<ul>'+s.i2c.map(a=>'<li>'+hex(a)+' · '+name(a)+'</li>').join('')+'</ul>'
    :'<p class="bajo">Nadie responde: revisá VCC y GND del módulo, y que SDA y SCL no estén cruzados.</p>';
  if(s.pcf<0){$('pcf').innerHTML='<p>No hay un PCF8574 en el bus.</p>';}
  else{
    let b='';
    for(let i=0;i<8;i++){const on=!(s.pcfState>>i&1);
      b+='<button class="'+(on?'on':'')+'" '+(locked?'disabled':'')+' onclick="post(\'/pcf?bit='+i+'\')">IN'+(i+1)+'</button>';}
    $('pcf').innerHTML='<p>Dirección '+hex(s.pcf)+'. Cada botón prende o apaga una entrada (P0 → IN1 … P7 → IN8).</p>'
      +'<div class="grid">'+b+'</div><p><button '+(locked?'disabled':'')+' onclick="post(\'/pcf\')">Apagar todo</button></p>';
  }
  $('pins').innerHTML=s.pins.map(p=>{
    const recien=p.ago>=0&&p.ago<8;
    let found='';
    if(p.kind=='DS18B20')found='<span class="hallado">DS18B20'+(p.n>1?' ×'+p.n:'')+'</span> '+(p.t===null?'':p.t+' °C');
    if(p.kind=='DHT22')found='<span class="hallado">DHT22</span> '+(p.t===null?'':p.t+' °C')+(p.h===null?'':' · '+p.h+' %');
    // Con pull-down, en bajo es su reposo: no se marca
    const lv=p.lv<0?'':(p.lv?'alto':(p.pd?'bajo':'<span class="bajo">bajo</span>'));
    const note=[p.note,p.pd?'tocar a 3,3 V':''].filter(Boolean).join(' · ')||'&nbsp;';
    const btn=s.busy==p.g?'pulsando…':'<button '+(locked?'disabled':'')+' onclick="post(\'/pulso?gpio='+p.g+'\')">Pulso</button>';
    return '<tr class="'+(recien?'recien':'')+'"><td><b>GPIO'+p.g+'</b><br><small>'+note
      +'</small></td><td>'+lv+(recien?'<br><small>cambió hace '+p.ago+' s</small>':'')
      +'</td><td>'+found+'</td><td>'+btn+'</td></tr>';
  }).join('');
}
async function refresh(){
  try{s=await(await fetch('/estado')).json();render();}
  catch(e){$('up').textContent='Sin conexión con la placa';}
}
setInterval(()=>{if(!sending)refresh();},1000);refresh();
</script></body></html>
)HTML";

static Probe* findPin(int gpio) {
    for (auto& p : pins) {
        if (p.gpio == gpio) return &p;
    }
    return nullptr;
}

static void handlePulse() {
    Probe* p = findPin(server.hasArg("gpio") ? server.arg("gpio").toInt() : -1);
    if (!p) {
        server.send(400, "text/plain", "GPIO fuera de la lista");
        return;
    }
    Serial.printf("GPIO%u: pulso (1 s alto, 1 s bajo)\n", p->gpio);
    busyGpio = p->gpio;
    pinMode(p->gpio, OUTPUT);
    digitalWrite(p->gpio, HIGH);
    delay(1000);
    digitalWrite(p->gpio, LOW);
    delay(1000);
    idle(*p);
    p->quietUntil = millis() + 200;
    busyGpio = -1;
    server.send(200, "text/plain", "ok");
}

static void handlePcf() {
    if (pcfAddr < 0) {
        server.send(409, "text/plain", "No hay un PCF8574 en el bus");
        return;
    }
    if (server.hasArg("bit")) {
        int bit = server.arg("bit").toInt();
        if (bit < 0 || bit > 7) {
            server.send(400, "text/plain", "Salida fuera de rango");
            return;
        }
        pcfState ^= (1 << bit);
    } else {
        pcfState = 0xFF;
    }
    Wire.beginTransmission(pcfAddr);
    Wire.write(pcfState);
    uint8_t err = Wire.endTransmission();
    Serial.printf("PCF8574 0x%02X <- 0x%02X%s\n", pcfAddr, pcfState, err ? " (sin respuesta)" : "");
    if (err) server.send(500, "text/plain", "El PCF8574 no respondió");
    else server.send(200, "text/plain", "ok");
}

void setup() {
    Serial.begin(115200, SERIAL_8N1, SERIAL_TX_ONLY);
    delay(100);
    Serial.println("\n\n[SONDEO] Inicio");

    for (auto& p : pins) {
        p.level = -1;
        idle(p);
    }
    Wire.begin(I2C_SDA, I2C_SCL);

    WiFi.persistent(false);
    WiFi.mode(WIFI_AP);
    WiFi.softAP(AP_NAME);
    Serial.printf("Red Wi-Fi \"%s\" (sin clave): abrir http://%s\n", AP_NAME,
                  WiFi.softAPIP().toString().c_str());

    server.on("/", HTTP_GET, [] { server.send_P(200, "text/html; charset=utf-8", PAGE); });
    server.on("/estado", HTTP_GET, [] { server.send(200, "application/json", stateJson()); });
    server.on("/pulso", HTTP_POST, handlePulse);
    server.on("/pcf", HTTP_POST, handlePcf);
    server.onNotFound([] { server.send(404, "text/plain", "No existe"); });
    server.begin();
}

void loop() {
    static uint32_t lastScan = 0, lastProbe = 0;
    static size_t next = 0;

    server.handleClient();
    sampleLevels();

    uint32_t now = millis();
    if (now - lastScan >= 2000) {
        lastScan = now;
        scanI2C();
    }
    if (now - lastProbe >= 600) {
        probeSensors(pins[next]);
        next = (next + 1) % PIN_COUNT;
        lastProbe = millis();
    }
}
