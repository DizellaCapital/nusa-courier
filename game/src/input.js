// Keyboard and mouse state: the control mapping from the briefing, and the mouse
// drag that orbits the chase camera.

const PREVENT = new Set([
  'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab',
]);

export function createInput() {
  const keys = new Set();
  const pressed = new Set();
  const mouse = { down: false, x: 0, y: 0, dx: 0, dy: 0, px: 0, py: 0 };

  window.addEventListener('keydown', (event) => {
    if (PREVENT.has(event.code)) event.preventDefault();
    keys.add(event.code);
    pressed.add(event.code);
  });
  window.addEventListener('keyup', (event) => keys.delete(event.code));
  window.addEventListener('blur', () => keys.clear());

  window.addEventListener('pointerdown', (event) => {
    mouse.down = true;
    mouse.px = event.clientX;
    mouse.py = event.clientY;
    mouse.x = event.clientX;
    mouse.y = event.clientY;
  });
  window.addEventListener('pointermove', (event) => {
    if (!mouse.down) return;
    mouse.dx += event.clientX - mouse.x;
    mouse.dy += event.clientY - mouse.y;
    mouse.x = event.clientX;
    mouse.y = event.clientY;
  });
  window.addEventListener('pointerup', () => {
    mouse.down = false;
    mouse.dx = 0;
    mouse.dy = 0;
  });
  window.addEventListener('pointercancel', () => {
    mouse.down = false;
    mouse.dx = 0;
    mouse.dy = 0;
  });

  const held = (code) => keys.has(code);

  function read() {
    const cameraPressed = pressed.delete('KeyC');
    const restartPressed = pressed.delete('KeyR');
    const input = {
      pitch: (held('KeyW') || held('ArrowUp') ? 1 : 0) - (held('KeyS') || held('ArrowDown') ? 1 : 0),
      roll: (held('KeyD') || held('ArrowRight') ? 1 : 0) - (held('KeyA') || held('ArrowLeft') ? 1 : 0),
      yaw: (held('KeyQ') ? 1 : 0) - (held('KeyE') ? 1 : 0),
      throttleUp: held('ShiftLeft') || held('ShiftRight'),
      throttleDown: held('ControlLeft') || held('ControlRight'),
      brakes: held('KeyB'),
      drop: held('Space'),
      camera: cameraPressed,
      restart: restartPressed,
      mute: pressed.delete('KeyM'),
      flaps: held('KeyF'),
    };
    return input;
  }

  function consumeMouse() {
    const delta = { dx: mouse.dx, dy: mouse.dy };
    mouse.dx = 0;
    mouse.dy = 0;
    return delta;
  }

  return { read, consumeMouse, isDown: held, mouse, keys: () => Array.from(keys) };
}