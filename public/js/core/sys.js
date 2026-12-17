// The system facade. kernel.js fills it at boot; every subsystem and app reaches the others through it.
export const sys = {
  version: '2.0.3',
  build: '2026.12',
  booted: false,
};
