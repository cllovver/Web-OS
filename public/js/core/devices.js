// Device service: what the browser lets us see and use — cameras, microphones, speakers, gamepads, displays,
// pointer and keyboard, and Bluetooth/HID/USB/Serial where those APIs exist.
export class Devices {
  constructor(bus) {
    this.bus = bus; this.gamepads = new Map(); this.paired = [];
    addEventListener('gamepadconnected', (e) => { this.gamepads.set(e.gamepad.index, e.gamepad.id); bus.emit('devices', 'gamepad'); });
    addEventListener('gamepaddisconnected', (e) => { this.gamepads.delete(e.gamepad.index); bus.emit('devices', 'gamepad'); });
    navigator.mediaDevices?.addEventListener?.('devicechange', () => bus.emit('devices', 'media'));
    addEventListener('keydown', () => { if (!this.keyboard) { this.keyboard = true; bus.emit('devices', 'keyboard'); } }, { once: false, passive: true });
    addEventListener('pointerdown', (e) => { if (!this.pointers) this.pointers = new Set(); if (!this.pointers.has(e.pointerType)) { this.pointers.add(e.pointerType); bus.emit('devices', 'pointer'); } }, { passive: true });
  }
  support() {
    return {
      bluetooth: 'bluetooth' in navigator, hid: 'hid' in navigator, usb: 'usb' in navigator, serial: 'serial' in navigator,
      media: !!navigator.mediaDevices?.enumerateDevices, gamepad: 'getGamepads' in navigator, screens: 'getScreenDetails' in window,
      sinkId: 'setSinkId' in HTMLMediaElement.prototype, wakeLock: 'wakeLock' in navigator, battery: 'getBattery' in navigator,
      vibrate: 'vibrate' in navigator, geolocation: 'geolocation' in navigator, midi: 'requestMIDIAccess' in navigator,
    };
  }
  async media() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    return (await navigator.mediaDevices.enumerateDevices()).map((d) => ({ id: d.deviceId, kind: d.kind, label: d.label, group: d.groupId }));
  }
  async unlockLabels(kind = 'audio') {
    const s = await navigator.mediaDevices.getUserMedia(kind === 'video' ? { video: true } : { audio: true });
    s.getTracks().forEach((t) => t.stop());
  }
  pads() { return [...(navigator.getGamepads?.() || [])].filter(Boolean).map((g) => ({ index: g.index, id: g.id, buttons: g.buttons.length, axes: g.axes.length, mapping: g.mapping })); }
  input() {
    const mm = (q) => matchMedia(q).matches;
    return { touch: navigator.maxTouchPoints || 0, coarse: mm('(pointer: coarse)'), fine: mm('(any-pointer: fine)'), hover: mm('(any-hover: hover)'), keyboardSeen: !!this.keyboard, pointerTypes: [...(this.pointers || [])] };
  }
  display() {
    return { width: screen.width, height: screen.height, availWidth: screen.availWidth, availHeight: screen.availHeight, dpr: devicePixelRatio, depth: screen.colorDepth, orientation: screen.orientation?.type || null, viewport: { w: innerWidth, h: innerHeight }, hdr: matchMedia('(dynamic-range: high)').matches, p3: matchMedia('(color-gamut: p3)').matches, refresh: null };
  }
  async screens() {
    if (!('getScreenDetails' in window)) return null;
    const d = await window.getScreenDetails();
    return d.screens.map((s) => ({ label: s.label, width: s.width, height: s.height, primary: s.isPrimary, internal: s.isInternal, dpr: s.devicePixelRatio, left: s.left, top: s.top }));
  }
  async pair(kind) {
    let dev;
    if (kind === 'bluetooth') dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true });
    else if (kind === 'hid') [dev] = await navigator.hid.requestDevice({ filters: [] });
    else if (kind === 'usb') dev = await navigator.usb.requestDevice({ filters: [] });
    else if (kind === 'serial') dev = await navigator.serial.requestPort();
    if (!dev) return null;
    const info = { kind, name: dev.name || dev.productName || (dev.getInfo ? `Порт ${JSON.stringify(dev.getInfo())}` : 'Устройство'), t: Date.now() };
    this.paired.push(info);
    this.bus.emit('devices', 'paired');
    return info;
  }
}
