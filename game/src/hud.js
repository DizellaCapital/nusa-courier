// The HUD: the always-on flight instruments (heading tape, altitude and vario,
// airspeed, throttle and fuel bars, hull lamp), the mission readout, event
// subtitles, and the cockpit panel canvas — artificial horizon, RPM, fuel,
// compass rose and annunciator lamps, drawn like flown instruments.

const KNOTS = 1.94384;
const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const DIM = '#7a5c34';

export function createHUD(elements) {
  const {
    hud, tape, altValue, veloValue, speedValue, throttleFill, fuelFill, hullLamp,
    missionText, subtitle, panel, panelCtx, warning,
  } = elements;

  const PX_PER_DEG = 3.4;
  let subtitleText = '';
  let subtitleUntil = 0;
  let lastAlt = 0;
  let lastVario = 0;
  let panelVisible = false;

  const forward = new THREE.Vector3();

  function buildTape() {
    const frag = document.createDocumentFragment();
    for (let h = -720; h <= 720; h += 5) {
      const tick = document.createElement('div');
      tick.className = 'tick' + (h % 30 === 0 ? ' major' : '');
      tick.style.left = `${(h + 720) * PX_PER_DEG}px`;
      if (h % 30 === 0) {
        const label = document.createElement('span');
        const deg = ((h % 360) + 360) % 360;
        if (deg % 90 === 0) label.textContent = String(deg);
        else label.textContent = CARDINALS[Math.round(deg / 45) % 8];
        tick.appendChild(label);
      }
      frag.appendChild(tick);
    }
    tape.appendChild(frag);
    const width = 1440 * PX_PER_DEG;
    tape.style.width = `${width}px`;
    tape.style.marginLeft = `${-width / 2}px`;
  }
  buildTape();

  function headingOf(state) {
    forward.set(0, 0, -1).applyQuaternion(state.quaternion);
    let deg = (Math.atan2(forward.x, -forward.z) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    return deg;
  }

  function say(text, ms = 2600) {
    subtitleText = text;
    subtitleUntil = performance.now() + ms;
    subtitle.textContent = text;
    subtitle.classList.add('show');
  }

  function warningFor(state) {
    if (state.engineOut) return 'ENGINE OUT — GLIDE';
    if (state.fuel < 12) return 'FUEL LOW — LAND NOW';
    if (!state.onGround && (state.airSpeed > 0 ? state.airSpeed : state.velocity.length()) > 0
      && (state.airSpeed > 0 ? state.airSpeed : state.velocity.length()) < 26) return 'STALL — PUSH OVER';
    if (state.hull < 25) return 'HULL CRITICAL';
    return '';
  }

  function update(state, mission, events, dt) {
    const now = performance.now();
    const heading = headingOf(state);
    tape.style.transform = `translateX(${-heading * PX_PER_DEG}px)`;

    const alt = state.position.y;
    altValue.textContent = String(Math.round(alt));
    lastVario = lastAlt === 0 ? 0 : (alt - lastAlt) / Math.max(dt, 0.001);
    lastAlt = alt;
    const v = Math.max(-30, Math.min(30, lastVario));
    veloValue.textContent = `${v >= 0 ? '▲' : '▼'} ${Math.abs(v).toFixed(1)}`;
    veloValue.className = 'velo' + (v > 2.5 ? ' climb' : v < -2.5 ? ' descent' : '');

    const airSpeed = state.airSpeed > 0 ? state.airSpeed : state.velocity.length();
    speedValue.textContent = String(Math.round(airSpeed * KNOTS));
    if (warning) {
      const text = warningFor(state);
      warning.textContent = text;
      warning.classList.toggle('show', Boolean(text));
    }

    throttleFill.style.width = `${state.throttle * 100}%`;
    fuelFill.style.width = `${state.fuel}%`;
    fuelFill.classList.toggle('low', state.fuel < 18);
    hullLamp.textContent = `HULL ${Math.round(state.hull)}`;
    hullLamp.classList.toggle('damaged', state.hull < 55);
    hullLamp.classList.toggle('critical', state.hull < 22);

    missionText.textContent = mission ? mission.hud(state) : '';

    if (now > subtitleUntil) subtitle.classList.remove('show');
    else subtitle.textContent = subtitleText;

    if (panelVisible) drawPanel(state, mission, events);
  }

  function setPanelVisible(visible) {
    panelVisible = visible;
    panel.style.display = visible ? 'block' : 'none';
  }

  // ---- the cockpit panel
  function drawPanel(state, mission, events) {
    const w = panel.width;
    const h = panel.height;
    const ctx = panelCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#151109';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#4a3a22';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.strokeStyle = '#2b2113';
    ctx.lineWidth = 1;
    ctx.strokeRect(9, 9, w - 18, h - 18);

    const amber = '#ffb45e';
    const dim = '#7a5c34';
    const red = '#ff5a4a';
    ctx.fillStyle = amber;
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('NUSA 7 · INSTALLED INSTRUMENTS', 22, 28);

    ctx.fillStyle = '#6b5636';
    for (const [x, y] of [[16, 16], [w - 16, 16], [16, h - 16], [w - 16, h - 16]]) {
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#2b2113';
      ctx.beginPath();
      ctx.moveTo(x - 3, y);
      ctx.lineTo(x + 3, y);
      ctx.stroke();
    }

    // artificial horizon
    const hx = 24;
    const hy = 44;
    const hw = 190;
    const hh = 150;
    ctx.fillStyle = '#0e1220';
    ctx.fillRect(hx, hy, hw, hh);
    ctx.strokeStyle = '#3a3a4a';
    ctx.strokeRect(hx, hy, hw, hh);
    const cx = hx + hw / 2;
    const cy = hy + hh / 2;
    const horizonY = cy - state.pitch * 26;
    ctx.save();
    ctx.beginPath();
    ctx.rect(hx, hy, hw, hh);
    ctx.clip();
    ctx.fillStyle = '#1d2740';
    ctx.fillRect(hx, hy, hw, Math.max(0, horizonY - hy));
    ctx.fillStyle = '#2c4430';
    ctx.fillRect(hx, horizonY, hw, hy + hh - horizonY);
    ctx.strokeStyle = 'rgba(255,180,94,0.75)';
    ctx.lineWidth = 1.5;
    for (let i = -4; i <= 4; i++) {
      const y = cy + i * 11 - state.pitch * 26;
      if (y < hy + 4 || y > hy + hh - 4) continue;
      ctx.beginPath();
      ctx.moveTo(cx - (Math.abs(i) === 2 ? 16 : 24), y);
      ctx.lineTo(cx + (Math.abs(i) === 2 ? 16 : 24), y);
      ctx.stroke();
    }
    ctx.strokeStyle = amber;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx - hw / 2 + 6, horizonY);
    ctx.lineTo(cx + hw / 2 - 6, horizonY);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,180,94,0.5)';
    ctx.beginPath();
    ctx.arc(cx, cy, 46, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
    ctx.fillStyle = amber;
    const ang = Math.PI / 2 + state.bank;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ang) * 40, cy + Math.sin(ang) * 40);
    ctx.lineTo(cx + Math.cos(ang + 0.5) * 40, cy + Math.sin(ang + 0.5) * 40);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = dim;
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PITCH / BANK', cx, hy + hh - 10);

    // RPM dial
    drawDial(240, 112, 56, 'RPM', 1500 + state.throttle * 1500, 2800, amber);

    // fuel gauge
    drawDial(372, 112, 56, 'FUEL', state.fuel, 100, state.fuel < 18 ? red : amber);

    // compass rose
    const cc = 240;
    const cy2 = 246;
    const rr = 44;
    ctx.strokeStyle = '#4a3a22';
    ctx.beginPath();
    ctx.arc(cc, cy2, rr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = dim;
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textAlign = 'center';
    ctx.fillText('HDG', cc - rr - 26, cy2 + 4);
    const heading = headingOf(state);
    ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].forEach((name, i) => {
      const a = (i / 8) * Math.PI * 2 - heading * (Math.PI / 180) - Math.PI / 2;
      ctx.fillStyle = amber;
      ctx.fillText(name, cc + Math.cos(a) * (rr - 12), cy2 + Math.sin(a) * (rr - 12) + 4);
    });
    ctx.strokeStyle = amber;
    ctx.beginPath();
    ctx.moveTo(cc, cy2 - 14);
    ctx.lineTo(cc, cy2 + 14);
    ctx.moveTo(cc - 14, cy2);
    ctx.lineTo(cc + 14, cy2);
    ctx.stroke();
    const needle = -heading * (Math.PI / 180) - Math.PI / 2;
    ctx.strokeStyle = red;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cc, cy2);
    ctx.lineTo(cc + Math.cos(needle) * 26, cy2 + Math.sin(needle) * 26);
    ctx.stroke();

    // annunciator lamps
    const lamps = [
      ['FUEL', state.fuel < 18],
      ['STALL', (state.airSpeed > 0 ? state.airSpeed : state.velocity.length()) < 26 && !state.onGround],
      ['GEAR', state.onGround],
      ['ENGINE', state.engineOut],
    ];
    lamps.forEach(([label, on], i) => {
      const x = 352 + (i % 2) * 78;
      const y = 300 + Math.floor(i / 2) * 16;
      ctx.fillStyle = on ? '#3a1410' : '#1c1710';
      ctx.fillRect(x, y, 66, 13);
      ctx.strokeStyle = '#4a3a22';
      ctx.strokeRect(x, y, 66, 13);
      ctx.fillStyle = on ? red : '#5b4a2e';
      ctx.font = '600 10px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(label, x + 8, y + 11);
    });

    ctx.fillStyle = '#241b10';
    ctx.fillRect(0, h - 6, w, 6);
  }

  function drawDial(cx, cy, radius, label, value, max, color) {
    const ctx = panelCtx;
    ctx.strokeStyle = '#4a3a22';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
    ctx.fillStyle = DIM;
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, cx, cy + radius + 26);
    const ratio = Math.max(0, Math.min(1, value / max));
    const angle = Math.PI * (0.15 + 0.7 * ratio);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle - Math.PI / 2) * (radius - 10), cy + Math.sin(angle - Math.PI / 2) * (radius - 10));
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.fillText(String(Math.round(value)), cx, cy - radius - 12);
  }

  return { update, say, setSubtitle: say, setPanelVisible };
}