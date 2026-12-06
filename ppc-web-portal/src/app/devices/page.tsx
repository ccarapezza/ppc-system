import { Suspense } from 'react';
import { DeviceManager } from '@/components/DeviceManager';

// DeviceManager lee la placa abierta de la dirección (?placa=…): eso se
// resuelve en el navegador, por eso va dentro de Suspense
export default function DevicesPage() {
  return (
    <Suspense fallback={null}>
      <DeviceManager />
    </Suspense>
  );
}
