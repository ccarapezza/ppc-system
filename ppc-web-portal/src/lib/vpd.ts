// Rango de VPD aceptable. Por debajo o por encima la placa lo da por zona de
// peligro: son los umbrales de VpdCalculator::classify en el firmware
// (lib/ppc-thm/src/core/VpdCalculator.cpp), y el de arriba es el que usa la
// regla de la nube (VPD_HIGH en infra/openremote/poc/provision_device.py).
// Si cambian allá, cambian acá.
export const VPD_ACCEPTABLE = { from: 0.4, to: 1.6 } as const;
