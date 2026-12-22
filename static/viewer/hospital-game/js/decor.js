// Hospital interior dressing: framed health posters and top-doctor boards on
// every blank wall, high coloured department friezes, overhead cross beams,
// spinning ceiling fans and coloured LED/point lighting. It also clears the
// benches that used to sit in the middle of the central walkway.
import * as THREE from 'three';

const FONT = '"Segoe UI", "Trebuchet MS", Arial, sans-serif';
const WALL_GAP = 0.045;

const DOCTORS = [
  { img: 'doctor_1.webp', name: 'Dr. Arjun Rao', dept: 'Cardiology', color: '#1d4ed8' },
  { img: 'doctor_2.webp', name: 'Dr. Meera Nair', dept: 'Neurology', color: '#7c3aed' },
  { img: 'doctor_3.webp', name: 'Dr. Vikram Shah', dept: 'Orthopaedics', color: '#b45309' },
  { img: 'doctor_4.webp', name: 'Dr. Priya Menon', dept: 'Paediatrics', color: '#db2777' },
  { img: 'doctor_5.webp', name: 'Dr. Rahul Verma', dept: 'General Medicine', color: '#0f766e' },
  { img: 'doctor_6.webp', name: 'Dr. Kavya Iyer', dept: 'Dermatology', color: '#be185d' },
  { img: 'doctor_7.webp', name: 'Dr. Sanjay Kulkarni', dept: 'ENT', color: '#0369a1' },
  { img: 'doctor_8.webp', name: 'Dr. Ananya Das', dept: 'Ophthalmology', color: '#15803d' },
];

const DISEASES = [
  { code: 'GM', dept: 'General Medicine', title: 'Fever & Diabetes', color: '#0f766e',
    symptoms: ['High temperature, chills or sweating', 'Constant thirst and tiredness', 'Frequent urination or blurred vision'],
    care: 'A nurse checks temperature and blood sugar. The doctor orders blood tests and starts safe medicine.' },
  { code: 'CARD', dept: 'Cardiology', title: 'High Blood Pressure', color: '#1d4ed8',
    symptoms: ['Headache or dizziness', 'Chest tightness or shortness of breath', 'Nose bleeds or irregular heartbeat'],
    care: 'Blood pressure and an ECG are checked. The doctor advises diet, exercise and daily tablets.' },
  { code: 'DERM', dept: 'Dermatology', title: 'Skin Allergy & Rash', color: '#be185d',
    symptoms: ['Itching, redness or small bumps', 'Dry or peeling skin patches', 'Swelling after a new soap or food'],
    care: 'The doctor checks the skin and asks about triggers. A cream and allergy tablet are given.' },
  { code: 'OPHT', dept: 'Ophthalmology', title: 'Eye Strain & Cataract', color: '#15803d',
    symptoms: ['Blurred or cloudy vision', 'Eye pain, watering or redness', 'Trouble reading or seeing at night'],
    care: 'An eye chart and torch test are done. The doctor gives glasses or plans a simple eye procedure.' },
  { code: 'ORTH', dept: 'Orthopaedics', title: 'Fracture & Back Pain', color: '#b45309',
    symptoms: ['Pain after a fall or injury', 'Swelling or inability to move a limb', 'Long-lasting back or joint pain'],
    care: 'The limb is examined and an X-ray is ordered. A plaster cast or physiotherapy is arranged.' },
  { code: 'PAED', dept: 'Paediatrics', title: 'Child Fever', color: '#db2777',
    symptoms: ['Warm forehead, poor feeding', 'Cough, cold or loose motion', 'Crying, low energy or vomiting'],
    care: 'A child nurse checks weight and temperature. The doctor gives syrup medicine and home-care advice.' },
  { code: 'NEURO', dept: 'Neurology', title: 'Migraine & Stroke', color: '#7c3aed',
    symptoms: ['Severe headache with light or sound', 'Weak face, arm or slurred speech', 'Sudden dizziness or memory loss'],
    care: 'A nerve test is done. Sudden weakness is treated as an emergency - the doctor acts at once.' },
  { code: 'ENT', dept: 'ENT', title: 'Ear Pain & Sinus', color: '#0369a1',
    symptoms: ['Ear ache or ringing sound', 'Blocked nose or face pressure', 'Sore throat or hearing loss'],
    care: 'Ear and throat examination is done. Drops, steam or nasal spray are given as needed.' },
  { code: 'PHAR', dept: 'Pharmacy', title: 'Safe Medicine Use', color: '#047857',
    symptoms: ['Do not share prescription tablets', 'Check expiry date and dose', 'Tell staff about allergies'],
    care: 'A pharmacist explains when and how to take each medicine. Ask for a free dose chart.' },
  { code: 'PATH', dept: 'Pathology Laboratory', title: 'Blood Test & Reports', color: '#9333ea',
    symptoms: ['Come with your doctor request slip', 'No food for 8 hours if asked', 'Tell the nurse about medicines'],
    care: 'A small blood sample is taken. Reports are ready the same day at the lab counter.' },
  { code: 'BILL', dept: 'Billing & Insurance', title: 'Billing & Insurance', color: '#c2410c',
    symptoms: ['Keep your card and ID ready', 'Ask for an itemised bill', 'Check insurance cover before tests'],
    care: 'The desk explains charges, insurance approval and payment options in simple words.' },
  { code: 'IMAG', dept: 'Imaging', title: 'X-ray & Ultrasound', color: '#0e7490',
    symptoms: ['Remove metal jewellery and belt', 'Tell staff if you may be pregnant', 'Cover tests take about 15 minutes'],
    care: 'A radiographer positions you for a safe scan. The doctor reads the image and explains the result.' },
];

const HEALTH = [
  { title: 'Hand Hygiene', color: '#0891b2',
    symptoms: ['Wash before and after patient contact', 'Use soap and water for 20 seconds', 'Cover coughs and sneezes with elbow'],
    care: 'Clean hands stop infection from spreading in the hospital.' },
  { title: 'Emergency Signs', color: '#dc2626',
    symptoms: ['Chest pain or trouble breathing', 'Weak face, arm or slurred speech', 'Heavy bleeding or fits'],
    care: 'Tell the nearest nurse or doctor at once. Do not wait in a queue.' },
  { title: 'Fall Prevention', color: '#d97706',
    symptoms: ['Call staff before getting up', 'Wear slippers with a firm grip', 'Keep the floor dry and clear'],
    care: 'Nurses assist you to the toilet and check your bed rails.' },
  { title: 'Healthy Diet', color: '#16a34a',
    symptoms: ['Eat fruit, salad and whole grains', 'Use less sugar and salt', 'Drink clean water during the day'],
    care: 'A balanced diet keeps sugar, pressure and weight safe.' },
  { title: 'Child Care', color: '#db2777',
    symptoms: ['Keep vaccines up to date', 'Wash hands before feeding', 'Give fluids when fever starts'],
    care: 'Bring your child for a check-up if fever lasts more than two days.' },
  { title: 'Patient Rights', color: '#4f46e5',
    symptoms: ['Ask about your illness and tests', 'Get a clear treatment plan', 'Keep your reports and bills safe'],
    care: 'Our staff respect your privacy and answer your questions.' },
];

const BANNERS = [
  { text: 'SM SMART HOSPITAL  •  TOP DOCTORS  •  HEALTH AWARENESS', a: '#0b4f6c', b: '#0e9aa7' },
  { text: 'PATIENT CARE  •  CLINICAL EXCELLENCE  •  DIAGNOSTICS & PHARMACY', a: '#123c69', b: '#1f6feb' },
  { text: 'GENERAL MEDICINE  •  FEVER  •  DIABETES  •  HEALTH CHECKS', a: '#0f766e', b: '#14b8a6' },
  { text: 'CARDIOLOGY  •  HEART CARE  •  BLOOD PRESSURE  •  ECG', a: '#1e3a8a', b: '#3b82f6' },
  { text: 'DERMATOLOGY  •  SKIN ALLERGY  •  RASH  •  ITCHING', a: '#9d174d', b: '#ec4899' },
  { text: 'OPHTHALMOLOGY  •  EYE CHECK  •  CATARACT  •  VISION CARE', a: '#166534', b: '#22c55e' },
  { text: 'ORTHOPAEDICS  •  BONE & JOINT  •  FRACTURE  •  BACK PAIN', a: '#92400e', b: '#f59e0b' },
  { text: 'PAEDIATRICS  •  CHILD HEALTH  •  VACCINATION  •  CHILD CARE', a: '#9d174d', b: '#f472b6' },
  { text: 'NEUROLOGY  •  BRAIN & NERVES  •  MIGRAINE  •  STROKE CARE', a: '#5b21b6', b: '#a78bfa' },
  { text: 'ENT  •  EAR  •  NOSE  •  THROAT  •  HEARING CARE', a: '#075985', b: '#38bdf8' },
  { text: 'PHARMACY  •  SAFE MEDICINE  •  DOSE GUIDE  •  REFILLS', a: '#065f46', b: '#34d399' },
  { text: 'PATHOLOGY LABORATORY  •  BLOOD TEST  •  SAME-DAY REPORTS', a: '#6b21a8', b: '#c084fc' },
  { text: 'BILLING  •  INSURANCE  •  CASH DESK  •  ITEMISED BILL', a: '#9a3412', b: '#fb923c' },
  { text: 'IMAGING  •  X-RAY  •  ULTRASOUND  •  CT SCAN', a: '#155e75', b: '#22d3ee' },
  { text: 'BONE & JOINT CARE  •  PHYSIOTHERAPY  •  SAFE MOBILITY', a: '#92400e', b: '#fbbf24' },
  { text: 'CHILD CARE  •  GROWTH CHECK  •  IMMUNISATION  •  NUTRITION', a: '#9d174d', b: '#f9a8d4' },
  { text: 'BRAIN & NERVE CARE  •  MIGRAINE CLINIC  •  STROKE HELP', a: '#5b21b6', b: '#c4b5fd' },
  { text: 'EAR, NOSE & THROAT  •  SINUS  •  HEARING  •  SPEECH', a: '#075985', b: '#7dd3fc' },
];

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function wrapLines(ctx, text, maxWidth, maxLines = 3) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width <= maxWidth || !line) line = test;
    else { lines.push(line); line = w; }
    if (lines.length >= maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

function makeTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function shade(hex, f) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * f)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * f)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * f)));
  return 'rgb(' + r + ',' + g + ',' + b + ')';
}

function drawMedicalCross(ctx, x, y, s, color) {
  ctx.fillStyle = color;
  roundRect(ctx, x - s * 0.18, y - s * 0.5, s * 0.36, s, s * 0.08); ctx.fill();
  roundRect(ctx, x - s * 0.5, y - s * 0.18, s, s * 0.36, s * 0.08); ctx.fill();
}

function drawDoctorPoster(ctx, w, h, doc, img) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#f8fcff'); g.addColorStop(1, '#dceef5');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  // top band
  ctx.fillStyle = doc.color; ctx.fillRect(0, 0, w, 112);
  const bg = ctx.createLinearGradient(0, 0, w, 0);
  bg.addColorStop(0, 'rgba(255,255,255,0.18)'); bg.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, 112);
  drawMedicalCross(ctx, 54, 56, 40, '#ffffff');
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = 'bold 34px ' + FONT; ctx.fillText('TOP DOCTORS', 92, 60);
  ctx.font = '600 17px ' + FONT; ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fillText('SM SMART HOSPITAL  •  SPECIALIST TEAM', 92, 88);

  // portrait card
  ctx.save();
  ctx.shadowColor = 'rgba(15,40,60,0.20)'; ctx.shadowBlur = 20; ctx.shadowOffsetY = 8;
  ctx.fillStyle = '#ffffff'; roundRect(ctx, 86, 132, w - 172, 342, 26); ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, 86, 132, w - 172, 342, 26); ctx.clip();
  const pg = ctx.createLinearGradient(0, 132, 0, 474);
  pg.addColorStop(0, shade(doc.color, 1.45)); pg.addColorStop(1, '#e9f4f8');
  ctx.fillStyle = pg; ctx.fillRect(86, 132, w - 172, 342);
  if (img && img.complete && img.naturalWidth) {
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const boxW = w - 210, boxH = 320;
    const sc = Math.min(boxW / iw, boxH / ih);
    const dw = iw * sc, dh = ih * sc;
    ctx.drawImage(img, (w - dw) / 2, 132 + (342 - dh) / 2 + 8, dw, dh);
  } else {
    ctx.fillStyle = shade(doc.color, 0.9);
    ctx.beginPath(); ctx.arc(w / 2, 252, 66, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(w / 2, 326, 104, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  // name plate
  ctx.textAlign = 'center';
  ctx.fillStyle = '#0f2a3a'; ctx.font = 'bold 38px ' + FONT;
  ctx.fillText(doc.name, w / 2, 520);
  ctx.fillStyle = doc.color; ctx.font = 'bold 25px ' + FONT;
  ctx.fillText(doc.dept, w / 2, 558);
  ctx.fillStyle = '#395665'; ctx.font = '600 18px ' + FONT;
  ctx.fillText('Top specialist  •  Book at reception', w / 2, 596);
  ctx.fillStyle = doc.color;
  roundRect(ctx, w / 2 - 58, 606, 116, 6, 3); ctx.fill();
}

function drawDiseasePoster(ctx, w, h, d) {
  ctx.fillStyle = '#f7fbfc'; ctx.fillRect(0, 0, w, h);
  const hg = ctx.createLinearGradient(0, 0, w, 0);
  hg.addColorStop(0, d.color); hg.addColorStop(1, shade(d.color, 1.35));
  ctx.fillStyle = hg; ctx.fillRect(0, 0, w, 124);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath(); ctx.arc(w - 46, 6, 92, 0, Math.PI * 2); ctx.fill();
  drawMedicalCross(ctx, w - 64, 56, 46, 'rgba(255,255,255,0.92)');
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = 'bold 20px ' + FONT; ctx.textAlign = 'left';
  roundRect(ctx, 26, 20, 58, 34, 17); ctx.fill();
  ctx.fillStyle = d.color; ctx.font = 'bold 20px ' + FONT; ctx.textAlign = 'center';
  ctx.fillText(d.code, 55, 45);
  ctx.textAlign = 'left'; ctx.fillStyle = '#ffffff';
  ctx.font = '600 20px ' + FONT; ctx.fillText(d.dept, 98, 44);
  ctx.font = 'bold 35px ' + FONT;
  const titleLines = wrapLines(ctx, d.title, w - 130, 2);
  titleLines.forEach((ln, i) => ctx.fillText(ln, 26, 86 + i * 34));

  // symptoms
  ctx.fillStyle = d.color; ctx.font = 'bold 22px ' + FONT;
  ctx.fillText('SYMPTOMS', 28, 166);
  ctx.fillStyle = shade(d.color, 0.55); ctx.fillRect(28, 178, w - 56, 3);
  ctx.fillStyle = '#1c3442'; ctx.font = '600 20px ' + FONT;
  let y = 210;
  d.symptoms.forEach((s) => {
    ctx.fillStyle = d.color; ctx.beginPath(); ctx.arc(36, y - 7, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1c3442';
    wrapLines(ctx, s, w - 86, 2).forEach((ln) => { ctx.fillText(ln, 52, y); y += 25; });
    y += 6;
  });

  // what happens
  y = Math.max(y + 8, 390);
  ctx.fillStyle = d.color; ctx.font = 'bold 22px ' + FONT;
  ctx.fillText('WHAT HAPPENS', 28, y);
  ctx.fillStyle = shade(d.color, 0.55); ctx.fillRect(28, y + 12, w - 56, 3);
  ctx.fillStyle = '#26404d'; ctx.font = '600 20px ' + FONT;
  y += 42;
  wrapLines(ctx, d.care, w - 56, 5).forEach((ln) => { ctx.fillText(ln, 28, y); y += 26; });

  // footer
  ctx.fillStyle = shade(d.color, 1.5); ctx.fillRect(0, h - 44, w, 44);
  ctx.fillStyle = d.color; ctx.font = 'bold 19px ' + FONT; ctx.textAlign = 'center';
  ctx.fillText('ASK OUR STAFF AT RECEPTION  •  SM SMART HOSPITAL', w / 2, h - 15);
}

function drawHealthPoster(ctx, w, h, p) {
  ctx.fillStyle = '#f8fbfc'; ctx.fillRect(0, 0, w, h);
  const hg = ctx.createLinearGradient(0, 0, w, 0);
  hg.addColorStop(0, p.color); hg.addColorStop(1, shade(p.color, 1.35));
  ctx.fillStyle = hg; ctx.fillRect(0, 0, w, 118);
  drawMedicalCross(ctx, 52, 54, 42, '#ffffff');
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.font = 'bold 34px ' + FONT;
  ctx.fillText('HEALTH GUIDE', 88, 54);
  ctx.font = '600 18px ' + FONT; ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillText('SM SMART HOSPITAL', 88, 82);
  ctx.fillStyle = '#0f2a3a'; ctx.font = 'bold 32px ' + FONT;
  ctx.fillText(p.title, 26, 164);
  ctx.fillStyle = p.color; ctx.fillRect(26, 176, w - 52, 3);
  ctx.fillStyle = '#1c3442'; ctx.font = '600 20px ' + FONT;
  let y = 216;
  p.symptoms.forEach((s) => {
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(34, y - 7, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1c3442';
    wrapLines(ctx, s, w - 82, 2).forEach((ln) => { ctx.fillText(ln, 50, y); y += 25; });
    y += 6;
  });
  y = Math.max(y + 12, 376);
  ctx.fillStyle = p.color; ctx.font = 'bold 21px ' + FONT; ctx.fillText('WHAT TO DO', 26, y);
  ctx.fillStyle = p.color; ctx.fillRect(26, y + 11, w - 52, 3);
  ctx.fillStyle = '#26404d'; ctx.font = '600 20px ' + FONT;
  y += 40;
  wrapLines(ctx, p.care, w - 52, 5).forEach((ln) => { ctx.fillText(ln, 26, y); y += 26; });
  ctx.fillStyle = shade(p.color, 1.5); ctx.fillRect(0, h - 42, w, 42);
  ctx.fillStyle = p.color; ctx.font = 'bold 19px ' + FONT; ctx.textAlign = 'center';
  ctx.fillText('PROTECT YOUR HEALTH  •  ASK OUR STAFF', w / 2, h - 14);
}

function makeBannerTexture(text, a, b) {
  return makeTexture(1024, 96, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, a); g.addColorStop(0.5, b); g.addColorStop(1, a);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(0, h - 12, w, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.fillRect(0, 8, w, 4);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold 38px ' + FONT;
    ctx.fillText(text, w / 2, h / 2 + 2);
  });
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export class HospitalDecor {
  constructor(scene, env, renderer) {
    this.scene = scene;
    this.env = env;
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.group.name = 'HOSPITAL_DECOR';
    this.fans = [];
    this.lightStrips = [];
    this.pointLights = [];
    this.posters = [];
    this.removedFurniture = 0;
    this.tableItems = 0;
    this.mugs = 0;
    this.hotMugs = 0;
    this.steamCount = 0;
    this.nameplates = 0;
    this.steamSprites = [];
    this.ceilingGroup = null;
    this.ceilingPanels = 0;
    this.cctv = [];
    this.tvSpots = [];
    this.tvLights = [];
    this.tvChannel = 0;
    this.tvTimer = 0;
    this.tvTexture = null;
    this.tvLed = null;
    this.ready = false;
  }

  async init() {
    this.removeWalkwayFurniture();
    await this._buildWallArt();
    this._buildBanners();
    this._buildCeilingAndLights();
    this._buildCeiling();
    this._buildCeilingPanels();
    this._buildCCTV();
    this._buildTVs();
    this._buildTableDetails();
    this.scene.add(this.group);
    this.ready = true;
    console.log('[HospitalDecor] Wall art, banners, lights, ' + this.fans.length + ' fans and '
      + this.tableItems + ' table details ready');
  }

  // Remove benches from the middle of the central spine and corridor B so the
  // walking path to every department stays clear.
  removeWalkwayFurniture() {
    const re = /PUB_Bench_(Spine|CorridorB)/i;
    let hidden = 0;
    this.scene.traverse((o) => {
      if (o.name && re.test(o.name)) { o.visible = false; hidden++; }
    });
    const before = (this.env.boxes || []).length;
    this.env.boxes = (this.env.boxes || []).filter((b) => !(b && re.test(b.name || '')));
    this.removedFurniture = hidden + (before - this.env.boxes.length);
    window.__game && (window.__game.decorRemoved = this.removedFurniture);
  }

  _boardMat(tex, glow = 0.22) {
    return new THREE.MeshStandardMaterial({
      map: tex, roughness: 0.58, metalness: 0.02,
      emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: glow,
    });
  }

  _addBoard(x, y, z, rotY, tex, w = 1.24, h = 1.55, frameColor = 0x263238) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    const back = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.12, h + 0.12, 0.06),
      new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.42, metalness: 0.45 })
    );
    back.castShadow = false; back.receiveShadow = false;
    g.add(back);
    const front = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this._boardMat(tex));
    front.position.z = 0.034;
    g.add(front);
    // thin gold inner edge
    const edge = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.04, h + 0.04, 0.012),
      new THREE.MeshStandardMaterial({ color: 0xd8b56a, roughness: 0.3, metalness: 0.8 })
    );
    edge.position.z = 0.026;
    g.add(edge);
    this.group.add(g);
    this.posters.push(g);
  }

  _addBanner(x, y, z, rotY, tex, w, h = 0.44) {
    const mat = new THREE.MeshStandardMaterial({
      map: tex, roughness: 0.5, metalness: 0.05,
      emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.5,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    this.group.add(m);
    // slim glowing rail under each frieze
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.035, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x9fe8ff, emissive: 0x5fd8ff, emissiveIntensity: 1.8, roughness: 0.4 })
    );
    rail.position.set(
      x + Math.sin(rotY) * 0.04,
      y - h / 2 - 0.045,
      z + Math.cos(rotY) * 0.04
    );
    rail.rotation.y = rotY;
    this.group.add(rail);
  }

  async _buildWallArt() {
    const imgs = await Promise.all(DOCTORS.map((d) => loadImage('/static/img/doctors/' + d.img)));
    const docTex = DOCTORS.map((d, i) => makeTexture(512, 640, (ctx, w, h) => drawDoctorPoster(ctx, w, h, d, imgs[i])));
    const disTex = DISEASES.map((d) => makeTexture(512, 640, (ctx, w, h) => drawDiseasePoster(ctx, w, h, d)));
    const healthTex = HEALTH.map((p) => makeTexture(512, 640, (ctx, w, h) => drawHealthPoster(ctx, w, h, p)));
    this._tex = { docs: docTex, diseases: disTex, health: healthTex };

    const B = (x, z, rotY, tex, y = 2.04, w = 1.24, h = 1.55) => {
      const nx = Math.sin(rotY) * WALL_GAP, nz = Math.cos(rotY) * WALL_GAP;
      this._addBoard(x + nx, y, z + nz, rotY, tex, w, h);
    };

    // ---- Lobby north wall (z = 9.1, faces the entrance/lobby, +Z) ----
    B(-31.0, 9.1, 0, docTex[0]);
    B(-26.8, 9.1, 0, docTex[1]);
    B(-22.4, 9.1, 0, docTex[2]);
    B(-15.5, 9.1, 0, docTex[3]);
    B(-12.5, 9.1, 0, docTex[4]);
    B(5.5, 9.1, 0, docTex[5]);
    B(8.5, 9.1, 0, docTex[6]);
    B(12.0, 9.1, 0, healthTex[0]);
    B(16.0, 9.1, 0, healthTex[1]);
    B(21.5, 9.1, 0, docTex[7]);
    B(25.5, 9.1, 0, healthTex[2]);
    B(29.5, 9.1, 0, disTex[11]);

    // ---- Corridor B south wall (z = -1.1, faces -Z) : department posters ----
    const southB = { PHAR: 8, PATH: 9, BILL: 10, IMAG: 11 };
    B(-30.6, -1.1, Math.PI, disTex[southB.PHAR]);
    B(-15.0, -1.1, Math.PI, disTex[southB.PATH]);
    B(6.6, -1.1, Math.PI, disTex[southB.BILL]);
    B(22.0, -1.1, Math.PI, disTex[southB.IMAG]);
    B(-22.4, -1.1, Math.PI, docTex[2]);
    B(-6.6, -1.1, Math.PI, healthTex[3]);
    B(15.0, -1.1, Math.PI, healthTex[4]);
    B(30.5, -1.1, Math.PI, docTex[6]);

    // ---- Corridor B north wall (z = -3.9, faces +Z) : top doctors ----
    [31.2, -22.4, -15.0, -6.6, 6.6, 14.8, 22.0, 30.2].forEach((x, i) => {
      const iz = x < -18.4 ? 0 : x < 2.9 ? 1 : x < 18.4 ? 2 : 3;
      this._addBoard(x, 2.04, -3.9 + WALL_GAP, 0, i % 2 ? docTex[iz + 4] : docTex[iz]);
    });

    // ---- Corridor A north wall (z = -17, faces +Z) : row-1 diseases + guides ----
    B(-30.6, -16.9, 0, disTex[0]);            // GM
    B(-15.0, -16.9, 0, disTex[1]);            // CARD
    B(6.6, -16.9, 0, disTex[2]);              // DERM
    B(22.0, -16.9, 0, disTex[3]);             // OPHT
    B(-22.0, -16.9, 0, healthTex[5]);
    B(-6.5, -16.9, 0, healthTex[0]);
    B(15.0, -16.9, 0, healthTex[1]);
    B(30.5, -16.9, 0, healthTex[2]);

    // ---- Corridor A south wall (z = -14, faces -Z) : row-2 diseases + doctors ----
    B(-30.6, -14.1, Math.PI, disTex[4]);      // ORTH
    B(-15.0, -14.1, Math.PI, disTex[5]);      // PAED
    B(6.6, -14.1, Math.PI, disTex[6]);        // NEURO
    B(22.0, -14.1, Math.PI, disTex[7]);       // ENT
    B(-22.0, -14.1, Math.PI, docTex[2]);
    B(-6.5, -14.1, Math.PI, docTex[3]);
    B(15.0, -14.1, Math.PI, docTex[1]);
    B(30.5, -14.1, Math.PI, docTex[6]);

    // ---- Central spine walls (x = ±2.9) ----
    const westZ = [-23.5, -19.5, -11.0, -7.2, 2.2, 6.2];
    westZ.forEach((z, i) => this._addBoard(-2.9 + WALL_GAP, 2.04, z, Math.PI / 2,
      [docTex[0], docTex[4], docTex[3], healthTex[3], healthTex[4], disTex[8]][i]));
    const eastZ = [-23.5, -19.5, -11.0, -7.2, 2.2, 6.2];
    eastZ.forEach((z, i) => this._addBoard(2.9 - WALL_GAP, 2.04, z, -Math.PI / 2,
      [docTex[5], docTex[2], docTex[1], healthTex[0], healthTex[5], disTex[9]][i]));

    // ---- Inside every department: disease board + doctor/health board on the
    // walls and a coloured high strip, so cinematic room close-ups and walk
    // view never show blank walls. ----
    const roomInfo = [
      // code, cx, cz, mid, backZ, backRot, sideX, sideRot, doc/health tex
      ['GM', -26.25, -22, 0, -26.86, 0, -33.86, Math.PI / 2, docTex[4]],
      ['CARD', -10.75, -22, 1, -26.86, 0, -18.36, Math.PI / 2, docTex[0]],
      ['DERM', 10.75, -22, 2, -26.86, 0, 3.14, Math.PI / 2, docTex[5]],
      ['OPHT', 26.25, -22, 3, -26.86, 0, 18.64, Math.PI / 2, docTex[7]],
      ['ORTH', -26.25, -9, 4, -4.14, Math.PI, -33.86, Math.PI / 2, docTex[2]],
      ['PAED', -10.75, -9, 5, -4.14, Math.PI, -18.36, Math.PI / 2, docTex[3]],
      ['NEURO', 10.75, -9, 6, -4.14, Math.PI, 3.14, Math.PI / 2, docTex[1]],
      ['ENT', 26.25, -9, 7, -4.14, Math.PI, 18.64, Math.PI / 2, docTex[6]],
      ['PHAR', -26.25, 4, 8, 8.86, Math.PI, -33.86, Math.PI / 2, healthTex[3]],
      ['PATH', -10.75, 4, 9, 8.86, Math.PI, -18.36, Math.PI / 2, healthTex[0]],
      ['BILL', 10.75, 4, 10, 8.86, Math.PI, 3.14, Math.PI / 2, healthTex[5]],
      ['IMAG', 26.25, 4, 11, 8.86, Math.PI, 18.64, Math.PI / 2, healthTex[2]],
    ];
    for (const [code, cx, cz, idx, bz, brot, sx, srot, sideTex] of roomInfo) {
      // Center of the back wall
      this._addBoard(cx, 2.22, bz, brot, disTex[idx], 1.34, 1.32, 0x37474f);
      // Side wall
      this._addBoard(sx, 2.22, cz, srot, sideTex, 1.3, 1.45, 0x455a64);
      // High colour strip near the top of the back wall
      const d = DISEASES[idx];
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(10.5, 0.09, 0.05),
        new THREE.MeshStandardMaterial({ color: d.color, emissive: d.color, emissiveIntensity: 1.2, roughness: 0.4 })
      );
      const nx = Math.sin(brot) * 0.05, nz = Math.cos(brot) * 0.05;
      strip.position.set(cx + nx, 3.2, bz + nz);
      strip.rotation.y = brot;
      this.group.add(strip);
    }
  }

  _buildBanners() {
    const tex = BANNERS.map((b) => makeBannerTexture(b.text, b.a, b.b));
    // Lobby high frieze (two 30 m stretches with the central corridor gap)
    this._addBanner(-18.5, 3.32, 9.1 + 0.05, 0, tex[0], 30.8);
    this._addBanner(18.5, 3.32, 9.1 + 0.05, 0, tex[1], 30.8);

    // Corridor A north side (GM, CARD, DERM, OPHT)
    this._addBanner(-26.25, 3.31, -16.9 + 0.05, 0, tex[2], 14.8);
    this._addBanner(-10.75, 3.31, -16.9 + 0.05, 0, tex[3], 14.8);
    this._addBanner(10.75, 3.31, -16.9 + 0.05, 0, tex[4], 14.8);
    this._addBanner(26.25, 3.31, -16.9 + 0.05, 0, tex[5], 14.8);
    // Corridor A south side (ORTH, PAED, NEURO, ENT)
    this._addBanner(-26.25, 3.31, -14.1 - 0.05, Math.PI, tex[6], 14.8);
    this._addBanner(-10.75, 3.31, -14.1 - 0.05, Math.PI, tex[7], 14.8);
    this._addBanner(10.75, 3.31, -14.1 - 0.05, Math.PI, tex[8], 14.8);
    this._addBanner(26.25, 3.31, -14.1 - 0.05, Math.PI, tex[9], 14.8);
    // Corridor B south side (PHAR, PATH, BILL, IMAG)
    this._addBanner(-26.25, 3.31, -1.1 - 0.05, Math.PI, tex[10], 14.8);
    this._addBanner(-10.75, 3.31, -1.1 - 0.05, Math.PI, tex[11], 14.8);
    this._addBanner(10.75, 3.31, -1.1 - 0.05, Math.PI, tex[12], 14.8);
    this._addBanner(26.25, 3.31, -1.1 - 0.05, Math.PI, tex[13], 14.8);
    // Corridor B north side
    this._addBanner(-26.25, 3.31, -3.9 + 0.05, 0, tex[14], 14.8);
    this._addBanner(-10.75, 3.31, -3.9 + 0.05, 0, tex[15], 14.8);
    this._addBanner(10.75, 3.31, -3.9 + 0.05, 0, tex[16], 14.8);
    this._addBanner(26.25, 3.31, -3.9 + 0.05, 0, tex[17], 14.8);

    // Central spine high friezes, one per room wall segment (x = ±2.9)
    const side = (x, z, len, rotY, t) => this._addBanner(x, 3.31, z, rotY, tex[t], len, 0.34);
    side(-2.86, -22, 9.8, Math.PI / 2, 3);
    side(-2.86, -9, 9.6, Math.PI / 2, 7);
    side(-2.86, 4, 9.6, Math.PI / 2, 10);
    side(2.86, -22, 9.8, -Math.PI / 2, 4);
    side(2.86, -9, 9.6, -Math.PI / 2, 8);
    side(2.86, 4, 9.6, -Math.PI / 2, 12);
  }

  _buildCeilingAndLights() {
    const beamMat = new THREE.MeshStandardMaterial({ color: 0xf2f6f8, roughness: 0.55, metalness: 0.1 });
    const ledColors = [0x67e8f9, 0xfde68a, 0xa7f3d0, 0xc4b5fd, 0xfbcfe8, 0x93c5fd];
    const addBeam = (w, d, x, z, colorIdx) => {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(w, 0.14, d), beamMat);
      beam.position.set(x, 3.47, z);
      this.group.add(beam);
      const col = ledColors[colorIdx % ledColors.length];
      const led = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(1.4, (w > d ? w * 0.55 : w * 0.5)), 0.035, Math.max(0.06, Math.min(w, d) * 0.45)),
        new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1.9, roughness: 0.35 })
      );
      led.position.set(x, 3.385, z);
      this.group.add(led);
      this.lightStrips.push({ mat: led.material, base: 1.9, phase: x * 0.21 + z * 0.13 });
    };

    // Lobby cross beams
    addBeam(24, 0.16, 0, 11.8, 0);
    addBeam(26, 0.16, 0, 14.2, 1);
    addBeam(22, 0.16, 0, 17.0, 2);
    // Central spine beams
    const spineBeams = [8.0, 5.0, 1.5, -2.0, -6.0, -9.5, -13.0];
    spineBeams.forEach((z, i) => addBeam(6.1, 0.16, 0, z, i));
    // Corridor A beams
    [-26.25, -18.5, -10.75, 10.75, 18.5, 26.25].forEach((x, i) => addBeam(0.16, 3.0, x, -15.5, i + 1));
    // Corridor B beams
    [-26.25, -18.5, -10.75, 0, 10.75, 18.5, 26.25].forEach((x, i) => addBeam(0.16, 3.0, x, -2.5, i + 3));

    // Spinning ceiling fans hung from beams
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x5b3a29, roughness: 0.6, metalness: 0.15 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xd7dee3, roughness: 0.35, metalness: 0.7 });
    const addFan = (x, z, color = 0xbfe9ff, scale = 1) => {
      const root = new THREE.Group();
      root.position.set(x, 3.46, z);
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.34, 8), metalMat);
      rod.position.y = -0.17; root.add(rod);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.11, 12), metalMat);
      hub.position.y = -0.36; root.add(hub);
      const rotor = new THREE.Group();
      rotor.position.y = -0.41;
      for (let i = 0; i < 4; i++) {
        const arm = new THREE.Group();
        arm.rotation.y = (i * Math.PI) / 2;
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.022, 0.14), bladeMat);
        blade.position.x = 0.37;
        arm.add(blade);
        rotor.add(arm);
      }
      root.add(rotor);
      const bulb = new THREE.Mesh(
        new THREE.CylinderGeometry(0.095, 0.075, 0.08, 12),
        new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: color, emissiveIntensity: 1.6, roughness: 0.3 })
      );
      bulb.position.y = -0.45; root.add(bulb);
      root.scale.setScalar(scale);
      if (scale < 1) { root.position.y = 3.46; }
      this.group.add(root);
      this.fans.push({ rotor, speed: 2.6 + Math.random() * 1.3, phase: Math.random() * 6 });
    };
    addFan(-8, 14.2, 0xffe0ad);
    addFan(8, 14.2, 0x9fe8ff);
    addFan(0, 11.8, 0xffffff);
    addFan(0, 17.0, 0xa7f3d0);
    addFan(0, 5.0, 0x93c5fd);
    addFan(0, -9.5, 0xc4b5fd);
    addFan(-18.5, -15.5, 0xfde68a);
    addFan(18.5, -15.5, 0xa7f3d0);
    addFan(-18.5, -2.5, 0x9fe8ff);
    addFan(18.5, -2.5, 0xfbcfe8);

    // Soft coloured point lights in the main public areas.
    const lights = [
      { pos: [0, 3.0, 14.0], color: 0xffd9a8, intensity: 22, dist: 26 },
      { pos: [0, 3.0, 1.5], color: 0x9fdcff, intensity: 18, dist: 22 },
      { pos: [0, 3.0, -15.3], color: 0xc4b5fd, intensity: 20, dist: 24 },
      { pos: [0, 3.0, -2.5], color: 0x9ff5df, intensity: 16, dist: 20 },
    ];
    for (const l of lights) {
      const pl = new THREE.PointLight(l.color, l.intensity, l.dist, 2);
      pl.position.set(l.pos[0], l.pos[1], l.pos[2]);
      this.scene.add(pl);
      this.pointLights.push(pl);
    }

    // Coloured low strip lights along the top of the lobby wall.
    const stripCols = [0x38bdf8, 0xfbbf24, 0x34d399, 0xf472b6, 0xa78bfa];
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(10.5, 0.05, 0.05),
        new THREE.MeshStandardMaterial({ color: stripCols[i], emissive: stripCols[i], emissiveIntensity: 1.5, roughness: 0.3 })
      );
      m.position.set(-26 + i * 13, 2.92, 9.2);
      this.group.add(m);
    }
  }

  // Realistic tabletop details: coffee mugs, doctor files, name plates, pens,
  // magazines, snacks, medicine bottles, laptops and desktop plants. Repeated
  // items use instanced meshes so the whole set costs only a few draw calls.
  _buildTableDetails() {
    const specs = {};
    const add = (cat, x, y, z, sx, sy, sz, color, ry = 0, rx = 0, rz = 0) => {
      (specs[cat] || (specs[cat] = [])).push({ x, y, z, sx, sy, sz, color, ry, rx, rz });
    };
    const local = (ox, oz, ry, dx, dz) => ({
      x: ox + dx * Math.cos(ry) + dz * Math.sin(ry),
      z: oz - dx * Math.sin(ry) + dz * Math.cos(ry),
    });
    const hotMugs = [];

    const addBox = (x, y, z, sx, sy, sz, color, ry = 0, rx = 0, rz = 0) =>
      add('box', x, y, z, sx, sy, sz, color, ry, rx, rz);
    const addMug = (x, y, z, ry = 0, color = 0xf8fafc, hot = false) => {
      add('mug', x, y + 0.048, z, 1, 1, 1, color, ry);
      add('coffee', x, y + 0.095, z, 1, 1, 1, 0x4a2c1d, ry);
      add('handle', x + Math.cos(ry) * 0.05, y + 0.053, z - Math.sin(ry) * 0.05, 1, 1, 1, color, ry);
      if (hot) hotMugs.push({ x, y, z });
    };
    const addFiles = (x, y, z, ry = 0, color = 0x3b82f6) => {
      addBox(x, y + 0.012, z, 0.235, 0.024, 0.31, color, ry);
      const p1 = local(x, z, ry, 0.012, 0.01);
      addBox(p1.x, y + 0.029, p1.z, 0.205, 0.009, 0.285, 0xf7f4ea, ry + 0.045);
      const p2 = local(x, z, ry, -0.018, -0.008);
      addBox(p2.x, y + 0.024, p2.z, 0.21, 0.008, 0.28, 0xffffff, ry - 0.06);
    };
    const addMagazine = (x, y, z, ry = 0, color = 0x1d4ed8) => {
      addBox(x, y + 0.008, z, 0.21, 0.014, 0.28, color, ry);
      const s = local(x, z, ry, 0, 0.105);
      addBox(s.x, y + 0.017, s.z, 0.17, 0.004, 0.035, 0xf8fafc, ry);
      const s2 = local(x, z, ry, 0.03, -0.04);
      addBox(s2.x, y + 0.017, s2.z, 0.12, 0.004, 0.018, 0xfde68a, ry);
    };
    const addPenCup = (x, y, z, color = 0x1f2937) => {
      add('penCup', x, y + 0.048, z, 1, 1, 1, color);
      const offs = [[-0.012, 0.01, 0.16, 0.14], [0.014, -0.008, -0.12, 0.1], [0.002, 0.015, 0.08, -0.18]];
      const penCols = [0x2563eb, 0xdc2626, 0x111827];
      offs.forEach((o, i) => add('pen', x + o[0], y + 0.082, z + o[1], 1, 1, 1, penCols[i], 0, o[2], o[3]));
    };
    const addPlate = (x, y, z, n = 3) => {
      add('plate', x, y + 0.007, z, 1, 1, 1, 0xf8fafc);
      const pts = [[0, 0], [0.032, 0.012], [-0.026, 0.02], [0.006, -0.03]];
      for (let i = 0; i < n; i++) {
        const p = pts[i % pts.length];
        add('cookie', x + p[0], y + 0.02, z + p[1], 1, 1, 1, i === 1 ? 0x8b5a2b : 0xc89b5c, i * 0.7);
      }
    };
    const addSucculent = (x, y, z, scale = 1) => {
      add('pot', x, y + 0.028 * scale, z, scale, scale, scale, 0xbf7856);
      const n = 6;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + 0.3;
        add('leaf', x + Math.cos(a) * 0.018 * scale, y + (0.068 + (i % 2) * 0.015) * scale,
          z + Math.sin(a) * 0.018 * scale,
          0.021 * scale, (0.06 + (i % 3) * 0.012) * scale, 0.021 * scale,
          i % 2 ? 0x4d9a5b : 0x3f8a4c, -a, 0.45 * Math.sin(a), 0.45 * Math.cos(a));
      }
    };
    const addMedicine = (x, y, z, ry = 0) => {
      const cols = [0xf97316, 0x0ea5e9];
      for (let i = 0; i < 2; i++) {
        const p = local(x, z, ry, -0.055 + i * 0.055, i ? 0.03 : -0.01);
        add('bottle', p.x, y + 0.036, p.z, 1, 1, 1, cols[i]);
        add('cap', p.x, y + 0.078, p.z, 1, 1, 1, 0xffffff);
      }
      const b = local(x, z, ry, 0.07, -0.045);
      addBox(b.x, y + 0.028, b.z, 0.085, 0.056, 0.05, 0xffffff, ry + 0.2);
      addBox(b.x, y + 0.04, b.z, 0.087, 0.012, 0.052, 0x34d399, ry + 0.2);
    };
    const addLaptop = (x, y, z, ry = 0) => {
      addBox(x, y + 0.01, z, 0.32, 0.02, 0.22, 0x9aa5ad, ry);
      addBox(x, y + 0.017, z, 0.28, 0.004, 0.13, 0x222831, ry);
      const s = local(x, z, ry, 0, -0.1);
      addBox(s.x, y + 0.125, s.z, 0.32, 0.21, 0.012, 0x4b5563, ry, -0.24, 0);
      const sc = local(x, z, ry, 0, -0.106);
      addBox(sc.x, y + 0.125, sc.z, 0.285, 0.175, 0.006, 0x93c5fd, ry, -0.24, 0);
    };
    const addTissueBox = (x, y, z, ry = 0, color = 0x5eead4) => {
      addBox(x, y + 0.04, z, 0.22, 0.08, 0.12, color, ry);
      addBox(x, y + 0.095, z, 0.12, 0.035, 0.035, 0xffffff, ry + 0.3, 0.2, 0.1);
    };
    const addCalculator = (x, y, z, ry = 0) => {
      addBox(x, y + 0.013, z, 0.11, 0.026, 0.16, 0x374151, ry);
      addBox(x, y + 0.027, z, 0.085, 0.004, 0.04, 0xa7f3d0, ry);
      const p = local(x, z, ry, 0, 0.035);
      addBox(p.x, y + 0.027, p.z, 0.075, 0.004, 0.045, 0x9ca3af, ry);
    };
    const addNameplate = (x, y, z, ry, title, sub, accent = '#0f766e') => {
      const tex = makeTexture(256, 80, (ctx, w, h) => {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#fffdf8'); g.addColorStop(1, '#f1e8d4');
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#c9a85b'; ctx.lineWidth = 5; ctx.strokeRect(4, 4, w - 8, h - 8);
        ctx.fillStyle = accent; ctx.fillRect(14, 14, 8, h - 28);
        ctx.fillStyle = '#173042'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.font = 'bold 24px ' + FONT; ctx.fillText(title, 34, 30);
        ctx.fillStyle = '#546b78'; ctx.font = '600 15px ' + FONT; ctx.fillText(sub, 34, 56);
      });
      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(0.27, 0.085),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0.05 })
      );
      face.position.set(x, y + 0.055, z);
      face.rotation.order = 'YXZ';
      face.rotation.set(-0.28, ry, 0);
      this.group.add(face);
      const nx = Math.sin(ry) * 0.01, nz = Math.cos(ry) * 0.01;
      addBox(x - nx, y + 0.052, z - nz, 0.285, 0.095, 0.018, 0x2b3238, ry, -0.28, 0);
      this.nameplates++;
    };

    // ---- Reception counters: mugs, files, pen cups, tissues and name plates ----
    for (const side of [-1, 1]) {
      addMug(side * 6.12, 1.02, 11.62, 0, 0xf8fafc, true);
      addFiles(side * 7.10, 1.02, 11.33, 0.08, side < 0 ? 0x2f6fb3 : 0x0f766e);
      addPenCup(side * 6.86, 1.02, 11.31);
      addTissueBox(side * 7.14, 1.02, 11.68, 0, 0x5eead4);
      addNameplate(side * 6.40, 1.02, 11.73, 0, 'RECEPTION', 'Help Desk - OPD & Billing', '#0f766e');
    }

    // ---- Doctor desks in every department ----
    const docFor = { GM: 4, CARD: 0, DERM: 5, OPHT: 7, ORTH: 2, PAED: 3, NEURO: 1, ENT: 6 };
    const deskFolder = {
      GM: 0x0f766e, CARD: 0x1d4ed8, DERM: 0xbe185d, OPHT: 0x15803d, ORTH: 0xb45309,
      PAED: 0xdb2777, NEURO: 0x7c3aed, ENT: 0x0369a1, PHAR: 0x047857, PATH: 0x9333ea,
      BILL: 0xc2410c, IMAG: 0x0e7490,
    };
    const doctorDesks = [
      ['CARD', -8.35, -23.0, 0.78, 0], ['DERM', 13.15, -23.0, 0.78, 0],
      ['OPHT', 28.65, -23.0, 0.78, 0], ['ORTH', -28.65, -8.0, 0.78, Math.PI],
      ['PAED', -13.15, -8.0, 0.78, Math.PI], ['NEURO', 8.35, -8.0, 0.78, Math.PI],
      ['ENT', 23.85, -8.0, 0.78, Math.PI], ['PHAR', -28.65, 5.0, 0.78, 0],
      ['PATH', -14.55, 5.6, 0.78, 0], ['IMAG', 20.35, 4.5, 0.78, -Math.PI / 2],
    ];
    for (const [code, cx, cz, top, rot] of doctorDesks) {
      const doc = DOCTORS[docFor[code]];
      const P = (dx, dz) => local(cx, cz, rot, dx, dz);
      let p = P(0.50, 0.10);
      addMug(p.x, top, p.z, rot + 0.35, 0xf8fafc, true);
      p = P(-0.46, 0.0);
      addFiles(p.x, top, p.z, rot + 0.07, deskFolder[code]);
      p = P(0.62, -0.14);
      addPenCup(p.x, top, p.z);
      p = P(-0.66, -0.15);
      addSucculent(p.x, top, p.z, 0.85);
      p = P(0, 0.285);
      addNameplate(p.x, top, p.z, rot, doc ? doc.name : 'Doctor', doc ? doc.dept : '', doc ? doc.color : '#0f766e');
      if (code === 'PHAR') {
        p = P(0.27, 0.16); addMedicine(p.x, top, p.z, rot + 0.2);
      } else if (code === 'PATH') {
        p = P(0.14, 0.17); addMedicine(p.x, top, p.z, rot - 0.15);
        p = P(-0.2, 0.18); add('bottle', p.x, top + 0.036, p.z, 1, 1, 1, 0xdc2626);
        add('cap', p.x, top + 0.078, p.z, 1, 1, 1, 0xffffff);
      } else if (code === 'IMAG') {
        p = P(0.24, 0.17); addCalculator(p.x, top, p.z, rot);
        p = P(-0.12, 0.16);
        addBox(p.x, top + 0.008, p.z, 0.24, 0.014, 0.3, 0x111827, rot + 0.08);
        addBox(p.x, top + 0.016, p.z, 0.2, 0.004, 0.24, 0x38bdf8, rot + 0.08);
      } else if (code === 'PAED') {
        p = P(0.28, 0.16); addBox(p.x, top + 0.022, p.z, 0.07, 0.044, 0.07, 0xfbbf24, rot + 0.3);
        p = P(0.16, 0.19); addBox(p.x, top + 0.022, p.z, 0.07, 0.044, 0.07, 0xf472b6, rot - 0.2);
      }
    }
    // Billing has two doctor desks; give both files, calculator, mug and plate.
    for (const cx of [14.75, 7.55]) {
      const cz = 6.4, top = 0.78;
      addMug(cx + 0.50, top, cz + 0.10, 0.35, 0xf8fafc, true);
      addFiles(cx - 0.46, top, cz, 0.07, deskFolder.BILL);
      addFiles(cx - 0.40, top + 0.04, cz, -0.1, 0xf59e0b);
      addPenCup(cx + 0.62, top, cz - 0.14);
      addSucculent(cx - 0.66, top, cz - 0.15, 0.85);
      addCalculator(cx + 0.24, top, cz + 0.17, 0.1);
      addNameplate(cx, top, cz + 0.285, 0, 'BILLING DESK', 'Cash & Insurance', '#c2410c');
    }
    // GM desk drawer unit (smaller desk surface)
    addMug(-28.25, 0.64, -22.42, 0.3, 0xf8fafc, true);
    addPenCup(-28.50, 0.64, -22.39);
    addNameplate(-28.38, 0.64, -22.30, 0, DOCTORS[4].name, 'General Medicine', DOCTORS[4].color);

    // ---- West lounge round table (lamp stays in the centre) ----
    addMug(-24.58, 0.68, 15.53, 0.6, 0xfef3c7, true);
    addMug(-23.93, 0.68, 15.58, -0.5, 0xffffff);
    addPlate(-24.55, 0.68, 14.84, 3);
    addMagazine(-23.94, 0.68, 14.82, 0.35, 0x1e3a8a);

    // ---- East cafe table ----
    addMug(23.00, 0.58, 14.93, 0, 0xfef3c7, true);
    addMug(24.76, 0.58, 14.93, 0, 0xffffff);
    addMug(23.03, 0.58, 15.60, Math.PI, 0xffffff, true);
    addMug(24.77, 0.58, 15.60, Math.PI, 0xbae6fd);
    addLaptop(23.65, 0.58, 15.22, 0.10);
    addPlate(24.38, 0.58, 15.28, 3);
    addMagazine(23.27, 0.58, 15.14, -0.35, 0xbe185d);

    // ---- Waiting-area coffee tables, side tables and round tables ----
    for (const side of [-1, 1]) {
      const x = side * 16.5, z = 13.6, y = 0.51;
      addMug(x - 0.38, y, z + 0.05, 0.3, 0xf8fafc, true);
      addMug(x + 0.38, y, z - 0.03, -0.3, 0xfde68a);
      addMagazine(x, y, z + 0.02, Math.PI / 2, side < 0 ? 0x0f766e : 0x7c3aed);
      addSucculent(x + side * 0.72, y, z - 0.05, 0.75);
    }
    for (const side of [-1, 1]) {
      const x = side * 19.8, z = 15.8, y = 0.63;
      addMug(x - 0.26, y, z + 0.18, 0.3, 0xf8fafc, true);
      addSucculent(x + 0.28, y, z + 0.06, 0.8);
      addMagazine(x + 0.02, y, z - 0.22, 0.6, side < 0 ? 0x15803d : 0xf97316);
    }
    for (const side of [-1, 1]) {
      const x = side * 12.6, z = -15.5, y = 0.56;
      addMug(x - 0.24, y, z + 0.16, 0.4, 0xfef3c7, true);
      addMug(x + 0.24, y, z - 0.10, -0.4, 0xffffff);
      addMagazine(x + 0.02, y, z + 0.22, 0.2, 0x0369a1);
      addSucculent(x - 0.22, y, z - 0.22, 0.75);
    }
    for (const side of [-1, 1]) {
      const x = side * 7.15, z = 15.52, y = 0.56;
      addMug(x - 0.13, y, z - 0.07, 0.3, 0xfef3c7, true);
      addMug(x + 0.13, y, z - 0.04, -0.3, 0xffffff);
      addMagazine(x, y, z + 0.11, Math.PI / 2, side < 0 ? 0x3b82f6 : 0xdb2777);
    }

    // ---- Build the instanced meshes ----
    const geo = {
      box: new THREE.BoxGeometry(1, 1, 1),
      mug: new THREE.CylinderGeometry(0.044, 0.038, 0.095, 12),
      coffee: new THREE.CylinderGeometry(0.036, 0.036, 0.006, 12),
      handle: new THREE.TorusGeometry(0.026, 0.007, 6, 10, Math.PI * 1.35),
      penCup: new THREE.CylinderGeometry(0.036, 0.031, 0.095, 10),
      pen: new THREE.CylinderGeometry(0.005, 0.005, 0.14, 6),
      plate: new THREE.CylinderGeometry(0.085, 0.07, 0.012, 16),
      cookie: new THREE.CylinderGeometry(0.022, 0.022, 0.012, 8),
      bottle: new THREE.CylinderGeometry(0.021, 0.021, 0.07, 10),
      cap: new THREE.CylinderGeometry(0.012, 0.012, 0.014, 8),
      pot: new THREE.CylinderGeometry(0.036, 0.028, 0.055, 10),
      leaf: new THREE.SphereGeometry(1, 6, 4),
    };
    const shadowCats = new Set(['box', 'mug', 'penCup', 'plate', 'bottle', 'pot']);
    const dummy = new THREE.Object3D();
    let total = 0;
    for (const cat of Object.keys(geo)) {
      const list = specs[cat];
      if (!list || !list.length) continue;
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: cat === 'coffee' ? 0.35 : cat === 'plate' || cat === 'mug' || cat === 'cap' ? 0.32 : 0.62,
        metalness: cat === 'penCup' || cat === 'pen' ? 0.45 : 0.03,
      });
      const mesh = new THREE.InstancedMesh(geo[cat], mat, list.length);
      mesh.name = 'DETAIL_' + cat;
      mesh.castShadow = shadowCats.has(cat);
      mesh.receiveShadow = true;
      const color = new THREE.Color();
      list.forEach((s, i) => {
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(s.rx, s.ry, s.rz, 'YXZ');
        dummy.scale.set(s.sx, s.sy, s.sz);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, color.setHex(s.color));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      if (mesh.computeBoundingSphere) mesh.computeBoundingSphere();
      this.group.add(mesh);
      total += list.length;
    }
    this.tableItems = total;
    this.mugs = (specs.mug || []).length;
    this.hotMugs = hotMugs.length;

    // ---- Soft animated steam above the hot coffee mugs ----
    const sc = document.createElement('canvas');
    sc.width = sc.height = 64;
    const sctx = sc.getContext('2d');
    const grad = sctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 64, 64);
    const steamTex = new THREE.CanvasTexture(sc);
    if ('colorSpace' in steamTex) steamTex.colorSpace = THREE.SRGBColorSpace;
    for (const m of hotMugs.slice(0, 12)) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: steamTex, transparent: true, opacity: 0.16, depthWrite: false,
      }));
      sp.position.set(m.x, m.y + 0.18, m.z);
      sp.scale.set(0.09, 0.15, 1);
      this.group.add(sp);
      this.steamSprites.push({ sprite: sp, baseY: m.y + 0.17, phase: this.steamSprites.length * 1.37 });
    }
    this.steamCount = this.steamSprites.length;
  }

  // Solid tiled ceiling that closes the open top in walk view and cinematic
  // tour. It hides the outside sky and trees; it is hidden only in the detached
  // 3D / top overview cameras so those views still show the rooms.
  _buildCeiling() {
    const g = new THREE.Group();
    g.name = 'DECOR_CEILING';
    this.ceilingGroup = g;
    this.group.add(g);
    const tileTex = makeTexture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#eef3f1'; ctx.fillRect(0, 0, w, h);
      let seed = 19;
      for (let i = 0; i < 70; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const x = seed % w; seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const y = seed % h;
        ctx.fillStyle = i % 2 ? 'rgba(190,205,200,0.35)' : 'rgba(255,255,255,0.5)';
        ctx.fillRect(x, y, 2, 2);
      }
      ctx.strokeStyle = '#c3d0cc'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, w - 4, h - 4);
    });
    tileTex.wrapS = tileTex.wrapT = THREE.RepeatWrapping;
    tileTex.repeat.set(64, 44);
    this.ceilingMat = new THREE.MeshStandardMaterial({
      map: tileTex, color: 0xffffff, roughness: 0.9, metalness: 0,
      emissive: 0xdde8e5, emissiveIntensity: 0.38,
    });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(68.3, 0.06, 48.4), this.ceilingMat);
    slab.position.set(0, 3.59, -3);
    slab.castShadow = false; slab.receiveShadow = true;
    g.add(slab);
    // Perimeter cove that closes the small gap above the outer walls.
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xe2eae8, roughness: 0.65, metalness: 0.08 });
    const trim = (w, d, x, z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.29, d), trimMat);
      m.position.set(x, 3.415, z); m.castShadow = false; g.add(m);
    };
    trim(68.3, 0.34, 0, -26.58);
    trim(68.3, 0.34, 0, 20.53);
    trim(0.34, 48.0, -33.73, -3);
    trim(0.34, 48.0, 33.73, -3);
  }

  // Flush recessed LED ceiling panel lights in the lobby, spine and all rooms.
  _buildCeilingPanels() {
    const panels = [];
    const add = (x, z, w, d, rot = 0) => panels.push({ x, z, w, d, rot });
    for (const x of [-29, -19, -9, 9, 19, 29]) {
      add(x, 19.5, 1.4, 0.62);
      add(x, 10.35, 1.4, 0.62);
    }
    for (const z of [6.8, 3.2, -0.6, -6.2, -9.3, -12.4]) add(0, z, 0.62, 1.9);
    const rooms = [[-26.25, -22], [-10.75, -22], [10.75, -22], [26.25, -22], [-26.25, -9], [-10.75, -9], [10.75, -9], [26.25, -9], [-26.25, 4], [-10.75, 4], [10.75, 4], [26.25, 4]];
    for (const [cx, cz] of rooms) {
      add(cx - 3.5, cz + 1.6, 1.5, 0.68);
      add(cx + 3.5, cz - 1.6, 1.5, 0.68);
    }
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const housing = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xcfd8d6, roughness: 0.5, metalness: 0.3 }), panels.length);
    housing.name = 'DECOR_ceiling_panel_frames';
    const light = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xfff8e8, toneMapped: false }), panels.length);
    light.name = 'DECOR_ceiling_panel_lights';
    const dummy = new THREE.Object3D();
    panels.forEach((p, i) => {
      dummy.position.set(p.x, 3.545, p.z); dummy.rotation.set(0, p.rot, 0);
      dummy.scale.set(p.w + 0.10, 0.03, p.d + 0.10); dummy.updateMatrix();
      housing.setMatrixAt(i, dummy.matrix);
      dummy.position.set(p.x, 3.524, p.z); dummy.scale.set(p.w, 0.012, p.d); dummy.updateMatrix();
      light.setMatrixAt(i, dummy.matrix);
    });
    housing.instanceMatrix.needsUpdate = true; light.instanceMatrix.needsUpdate = true;
    if (housing.computeBoundingSphere) housing.computeBoundingSphere();
    if (light.computeBoundingSphere) light.computeBoundingSphere();
    this.group.add(housing, light);
    this.ceilingPanels = panels.length;
  }

  // Ceiling CCTV cameras that slowly sweep the lobby and corridors.
  _buildCCTV() {
    const mountMat = new THREE.MeshStandardMaterial({ color: 0x1f2933, roughness: 0.45, metalness: 0.6 });
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.5 });
    const lensMat = new THREE.MeshBasicMaterial({ color: 0x0b1220, toneMapped: false });
    const ledMat = new THREE.MeshBasicMaterial({ color: 0xff3b30, toneMapped: false });
    const camGeo = new THREE.BoxGeometry(0.14, 0.12, 0.30);
    const hoodGeo = new THREE.BoxGeometry(0.17, 0.022, 0.34);
    const lensGeo = new THREE.CylinderGeometry(0.046, 0.046, 0.035, 14);
    const ringGeo = new THREE.TorusGeometry(0.046, 0.008, 6, 16);
    const stemGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.26, 8);
    const plateGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.022, 12);
    const jointGeo = new THREE.SphereGeometry(0.05, 8, 6);
    const ledGeo = new THREE.SphereGeometry(0.011, 6, 4);
    const spots = [
      [-20, 10.15, 0, 0.5, 0], [20, 10.15, 0, 0.5, 1.7],
      [-14.5, -16.35, 0, 0.45, 0.8], [14.5, -16.35, 0, 0.45, 2.4],
      [-14.5, -3.55, 0, 0.45, 3.1], [14.5, -3.55, 0, 0.45, 4.2],
    ];
    for (const [x, z, yaw, swing, phase] of spots) {
      const g = new THREE.Group(); g.position.set(x, 0, z);
      const plate = new THREE.Mesh(plateGeo, mountMat); plate.position.y = 3.545; g.add(plate);
      const stem = new THREE.Mesh(stemGeo, mountMat); stem.position.y = 3.405; g.add(stem);
      const joint = new THREE.Mesh(jointGeo, mountMat); joint.position.y = 3.265; g.add(joint);
      const head = new THREE.Group(); head.position.set(0, 3.24, 0); head.rotation.y = yaw;
      const body = new THREE.Mesh(camGeo, bodyMat); body.position.y = -0.01; head.add(body);
      const hood = new THREE.Mesh(hoodGeo, mountMat); hood.position.set(0, 0.055, 0); head.add(hood);
      const lens = new THREE.Mesh(lensGeo, lensMat); lens.rotation.x = Math.PI / 2; lens.position.set(0, -0.01, 0.166); head.add(lens);
      const ring = new THREE.Mesh(ringGeo, mountMat); ring.position.set(0, -0.01, 0.186); head.add(ring);
      const led = new THREE.Mesh(ledGeo, ledMat); led.position.set(0.048, 0.03, 0.155); head.add(led);
      g.add(head);
      this.group.add(g);
      this.cctv.push({ head, baseYaw: yaw, swing, phase });
    }
  }

  // Two ceiling-hung lobby TVs with an animated health / OPD info channel.
  // Press E near a TV to change the channel (see interactions.js).
  _buildTVs() {
    const c = document.createElement('canvas');
    c.width = 640; c.height = 360;
    this.tvCtx = c.getContext('2d');
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    this.tvTexture = tex;
    const screenMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    const bezelMat = new THREE.MeshStandardMaterial({ color: 0x0f1720, roughness: 0.35, metalness: 0.55 });
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.7 });
    const ledMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, toneMapped: false });
    this.tvLed = ledMat;
    const screenGeo = new THREE.PlaneGeometry(1.38, 0.76);
    const bezelGeo = new THREE.BoxGeometry(1.54, 0.88, 0.07);
    const spots = [{ x: -17, z: 16.05, yaw: Math.PI }, { x: 17, z: 16.05, yaw: Math.PI }];
    for (const s of spots) {
      const g = new THREE.Group();
      g.name = 'PROP_LobbyTV';
      g.position.set(s.x, 2.62, s.z);
      g.rotation.y = s.yaw;
      const bezel = new THREE.Mesh(bezelGeo, bezelMat); g.add(bezel);
      const screen = new THREE.Mesh(screenGeo, screenMat); screen.position.z = 0.039; g.add(screen);
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 6), ledMat); led.position.set(0.70, -0.40, 0.046); g.add(led);
      const mount = new THREE.Group(); mount.position.set(s.x, 0, s.z);
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.025, 16), poleMat); plate.position.y = 3.545; mount.add(plate);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.50, 10), poleMat); pole.position.y = 3.29; mount.add(pole);
      const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.10, 0.13), poleMat); clamp.position.y = 3.04; mount.add(clamp);
      this.group.add(mount, g);
      this.tvSpots.push({ x: s.x, z: s.z, y: 2.05 });
      const pl = new THREE.PointLight(0xbfe3ff, 3.2, 6.5, 2);
      pl.position.set(s.x, 2.55, s.z - 0.35);
      this.scene.add(pl);
      this.tvLights.push(pl);
      this.pointLights.push(pl);
    }
    this.tvChannel = 0;
    this._drawTv(0);
  }

  _drawTv(t) {
    if (!this.tvCtx) return;
    const ctx = this.tvCtx, w = 640, h = 360;
    ctx.fillStyle = '#050a0f'; ctx.fillRect(0, 0, w, h);
    if (this.tvChannel !== 2) {
      const ch = this.tvChannel;
      const pal = ch === 0 ? ['#0b3b63', '#0e7490'] : ['#3b1d6e', '#7c3aed'];
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, pal[0]); g.addColorStop(1, pal[1]);
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      ctx.beginPath(); ctx.arc(w - 70, 70, 150, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(40, h, 120, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(4,15,25,0.45)'; ctx.fillRect(0, 0, w, 54);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = 'bold 26px ' + FONT; ctx.fillText('SM SMART HOSPITAL', 24, 28);
      const d = new Date();
      const clock = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      ctx.font = 'bold 20px ' + FONT; ctx.textAlign = 'right';
      ctx.fillText((ch === 0 ? 'HEALTH LIVE' : 'OPD INFO') + '  •  ' + clock, w - 22, 28);
      const slide = Math.floor(t / 6) % 3;
      if (ch === 0) {
        const item = HEALTH[(slide * 2) % HEALTH.length];
        ctx.textAlign = 'left'; ctx.fillStyle = '#ffffff'; ctx.font = 'bold 44px ' + FONT;
        ctx.fillText(item.title, 32, 108);
        ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.font = '600 23px ' + FONT;
        item.symptoms.slice(0, 2).forEach((s, i) => ctx.fillText('•  ' + s, 36, 162 + i * 38));
        roundRect(ctx, w - 162, 92, 130, 130, 22); ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.fillRect(w - 113, 118, 32, 80); ctx.fillRect(w - 137, 142, 80, 32);
        for (let i = 0; i < 3; i++) {
          ctx.beginPath(); ctx.arc(w - 60 - i * 20, 244, 5, 0, Math.PI * 2);
          ctx.fillStyle = i === slide ? '#ffffff' : 'rgba(255,255,255,0.35)'; ctx.fill();
        }
      } else {
        ctx.textAlign = 'left'; ctx.fillStyle = '#ffffff'; ctx.font = 'bold 38px ' + FONT;
        ctx.fillText('Today at the Hospital', 32, 100);
        const rows = [['A-102', 'Cardiology  •  Room 3', 'Now'], ['B-217', 'Pharmacy  •  Counter 2', 'Next'], ['C-045', 'Billing  •  Desk 1', 'Next'], ['D-118', 'Imaging  •  X-Ray Room', 'Wait']];
        ctx.font = '600 22px ' + FONT;
        rows.forEach((r, i) => {
          const y = 142 + i * 44;
          ctx.fillStyle = 'rgba(255,255,255,0.12)'; roundRect(ctx, 26, y - 20, w - 52, 36, 10); ctx.fill();
          ctx.fillStyle = '#fde68a'; ctx.textAlign = 'left'; ctx.fillText(r[0], 42, y);
          ctx.fillStyle = '#ffffff'; ctx.fillText(r[1], 130, y);
          ctx.textAlign = 'right'; ctx.fillStyle = '#a7f3d0'; ctx.fillText(r[2], w - 42, y);
        });
      }
      ctx.fillStyle = 'rgba(2,10,18,0.72)'; ctx.fillRect(0, h - 48, w, 48);
      ctx.save(); ctx.beginPath(); ctx.rect(0, h - 48, w, 48); ctx.clip();
      const tick = 'OPD 8 AM - 8 PM   •   Emergency 24 x 7   •   Free blood pressure check at Reception   •   Wash your hands   •   ';
      ctx.font = 'bold 21px ' + FONT; ctx.fillStyle = '#e0f2fe'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(tick).width;
      const tx = -(t * 70) % tw;
      ctx.fillText(tick, tx, h - 24); ctx.fillText(tick, tx + tw, h - 24);
      ctx.restore();
      ctx.beginPath(); ctx.arc(22, 332, 6, 0, Math.PI * 2);
      ctx.fillStyle = Math.sin(t * 4) > 0 ? '#ef4444' : '#7f1d1d'; ctx.fill();
    } else {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, 'rgba(255,255,255,0.05)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,0.03)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.font = '600 18px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('TV off — press E near the TV to switch on', w / 2, h / 2);
    }
    if (this.tvTexture) this.tvTexture.needsUpdate = true;
  }

  cycleTv() {
    this.tvChannel = (this.tvChannel + 1) % 3;
    if (this.tvLed) this.tvLed.color.setHex(this.tvChannel === 2 ? 0x7f1d1d : 0x22c55e);
    for (const l of this.tvLights) l.intensity = this.tvChannel === 2 ? 0.25 : 3.2;
    this._drawTv(performance.now() * 0.001);
    return ['Health Live', 'OPD Info', 'Off'][this.tvChannel];
  }

  update(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    for (const f of this.fans) f.rotor.rotation.y += dt * f.speed;
    const t = performance.now() * 0.001;
    // Ceiling is on in walk view and cinematic tour; hidden only in the
    // detached 3D / top overview cameras so the rooms stay visible there.
    const game = window.__game;
    const ov = game && game.overviewCamera;
    if (this.ceilingGroup) this.ceilingGroup.visible = !(ov && ov.active && ov.presetName !== 'cinematic');
    if (this.ceilingMat) this.ceilingMat.emissiveIntensity = 0.37 + Math.sin(t * 0.7) * 0.025;
    for (const c of this.cctv) {
      c.head.rotation.y = c.baseYaw + Math.sin(t * 0.5 + c.phase) * c.swing;
      c.head.rotation.x = 0.17 + Math.sin(t * 0.37 + c.phase) * 0.06;
    }
    this.tvTimer += dt;
    if (this.tvTimer >= 0.2) { this.tvTimer = 0; this._drawTv(t); }
    for (const s of this.lightStrips) {
      s.mat.emissiveIntensity = s.base + Math.sin(t * 0.9 + s.phase) * 0.22;
    }
    for (const s of this.steamSprites) {
      const k = ((t * 0.5 + s.phase) % 1 + 1) % 1;
      s.sprite.position.y = s.baseY + k * 0.15;
      s.sprite.scale.set(0.06 + k * 0.07, 0.11 + k * 0.09, 1);
      s.sprite.material.opacity = 0.2 * (1 - k) * (0.55 + 0.45 * Math.sin(t * 2.1 + s.phase));
    }
  }

  getState() {
    return {
      ready: this.ready,
      posters: this.posters.length,
      fans: this.fans.length,
      pointLights: this.pointLights.length,
      tableItems: this.tableItems,
      mugs: this.mugs,
      hotMugs: this.hotMugs,
      steamWisps: this.steamCount,
      nameplates: this.nameplates,
      removedFurniture: this.removedFurniture,
      ceilingPanels: this.ceilingPanels,
      ceilingVisible: !!(this.ceilingGroup && this.ceilingGroup.visible),
      cctvCameras: this.cctv.length,
      tvs: this.tvSpots.length,
      tvChannel: this.tvChannel,
      tvOn: this.tvChannel !== 2,
      textures: this._tex ? { doctors: this._tex.docs.length, diseases: this._tex.diseases.length, health: this._tex.health.length } : null,
    };
  }
}
