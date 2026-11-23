#!/usr/bin/env python3
"""Tests de ota.py (firma e identidad). Usa claves descartables:  python3 test_ota.py"""
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

import ota

MARK = b"PPCFW|ppc-sim|1.2.3|"


class SigningTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        ota.KEYS = Path(cls.tmp.name)
        for n in ("a", "b"):
            key = ota.KEYS / f"{n}.key"
            subprocess.run(["openssl", "ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", key], check=True)
            subprocess.run(["openssl", "ec", "-in", key, "-pubout", "-out", ota.KEYS / f"{n}.pub"], check=True, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def key(self, n): return ota.KEYS / f"{n}.key"
    def pub(self, n): return ota.KEYS / f"{n}.pub"

    def test_roundtrip_many(self):
        # Muchas firmas: r o s con ceros a la izquierda o bit alto prendido
        for i in range(60):
            fw = os.urandom(200 + i) + MARK
            signed = ota.sign(fw, self.key("a"))
            self.assertEqual(len(signed), len(fw) + 68)
            self.assertEqual(signed[-4:], b"\x40\0\0\0")
            self.assertTrue(ota.verify(signed, self.pub("a")))

    def test_der_raw_roundtrip_edges(self):
        for r, s in [(1, 1), (2**255, 2**255), (2**256 - 1, 1), (127, 128), (2**248, 2**7)]:
            raw = r.to_bytes(32, "big") + s.to_bytes(32, "big")
            self.assertEqual(ota.der_to_raw(ota.raw_to_der(raw)), raw)

    def test_rejects_tampering(self):
        signed = bytearray(ota.sign(os.urandom(500) + MARK, self.key("a")))
        for pos in (0, 250, 505, 519, 521, len(signed) - 5):
            bad = bytearray(signed)
            bad[pos] ^= 1
            self.assertFalse(ota.verify(bytes(bad), self.pub("a")), pos)

    def test_rejects_other_key_truncated_unsigned(self):
        fw = os.urandom(500) + MARK
        signed = ota.sign(fw, self.key("a"))
        self.assertFalse(ota.verify(signed, self.pub("b")))
        self.assertFalse(ota.verify(signed[:-1], self.pub("a")))
        self.assertFalse(ota.verify(fw, self.pub("a")))
        self.assertFalse(ota.verify(b"", self.pub("a")))

    def test_identity(self):
        self.assertEqual(ota.identity(b"\xe9xx" + MARK + b"yy"), ("ppc-sim", "1.2.3"))
        self.assertEqual(ota.identity(MARK + b"--" + MARK), ("ppc-sim", "1.2.3"))
        for bad in (b"nada", MARK + b"PPCFW|ppc-board|1.2.3|", b"PPCFW|PPC|1.0.0|"):
            with self.assertRaises(SystemExit):
                ota.identity(bad)

    def test_normalize_mac(self):
        self.assertEqual(ota.normalize_mac("aa:bb:cc:dd:ee:ff"), "AABBCCDDEEFF")
        for bad in ("", "AABBCC", "AABBCCDDEEFG", "AABBCCDDEEFF00"):
            with self.assertRaises(SystemExit):
                ota.normalize_mac(bad)


if __name__ == "__main__":
    unittest.main()
