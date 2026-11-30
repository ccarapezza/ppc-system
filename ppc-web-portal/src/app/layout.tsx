import type { Metadata, Viewport } from "next";
import { Archivo, B612_Mono } from "next/font/google";
import "./globals.css";
import Navbar from "@/layout/Navbar";
import Footer from "@/layout/Footer";
import { Providers } from "@/components/Providers";

// Archivo variable con eje de ancho: ensanchada para títulos, normal para texto
const archivo = Archivo({
  variable: "--font-archivo",
  subsets: ["latin"],
  axes: ["wdth"],
});

// Monoespaciada de cabina (Airbus): distingue bien letras y números del código
const b612Mono = B612_Mono({
  variable: "--font-b612-mono",
  subsets: ["latin"],
  weight: ["400", "700"],
});

export const metadata: Metadata = {
  title: "PPC · Portal de tus placas",
  description:
    "Mirá y manejá tus placas PPC desde cualquier lugar: temperatura, humedad y VPD en vivo, salidas y horarios. Vinculá tu placa en cuatro pasos.",
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // Las variables de las fuentes van en <html>: el tema de Tailwind las lee desde :root
    <html lang="es" className={`${archivo.variable} ${b612Mono.variable}`}>
      <body>
        <Providers>
          <div className="flex min-h-svh flex-col">
            <Navbar />
            <main className="flex-1">{children}</main>
            <Footer />
          </div>
        </Providers>
      </body>
    </html>
  );
}
