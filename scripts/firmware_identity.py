"""
PlatformIO script (pre): identidad del firmware.

Define PPC_FW_ENV (el entorno, p. ej. "ppc-board") y PPC_FW_VERSION (archivo
VERSION de la raíz, o la variable de entorno PPC_FW_VERSION). El firmware las
embebe en el binario y la actualización remota (OTA) las usa para no instalar
firmware de otro modelo ni versiones viejas.
"""

Import("env")

import os
import re

version = os.environ.get("PPC_FW_VERSION") or open(os.path.join(env["PROJECT_DIR"], "VERSION")).read().strip()
if not re.fullmatch(r"(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}", version):
    raise SystemExit("Versión de firmware inválida (tiene que ser A.B.C): %r" % version)

env.Append(CPPDEFINES=[
    ("PPC_FW_ENV", env.StringifyMacro(env["PIOENV"])),
    ("PPC_FW_VERSION", env.StringifyMacro(version)),
])
