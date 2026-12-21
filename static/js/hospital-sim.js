/* MediCare AI - interactive 3D hospital simulation.
 * Building geometry comes from the hospital map data; patients and statuses
 * come from the real queue API, so routing stays on the Flask side.
 */
(function () {
    'use strict';

    var host = document.getElementById('simScene');
    var app = document.getElementById('simApp');
    var loading = document.getElementById('simLoading');
    if (!host || !app) return;

    if (!(window.THREE && window.THREE.WebGLRenderer)) {
        loading.innerHTML = '<p>3D is unavailable in this browser. <a href="/map" style="color:#7dd3fc">Open the 2D map</a>.</p>';
        return;
    }

    var THREE = window.THREE;
    var S = 0.1;
    var WALL_H = 2.8;
    var WALL_T = 0.2;
    var WALK_SPEED = 1.15;
    var MAX_PATIENTS = 10;

    var renderer, scene, camera, controls, clock;
    var sunLight;
    var characters = [];
    var stateData = null;
    var selectedDept = null;
    var running = true;
    var speed = 1;
    var connectionOk = false;
    var pollTimer = null;
    var cameraAnim = null;
    var buildingGroup = null;
    var roofGroup = null;
    var staffGroup = null;
    var labelCache = {};
    var selectedRoomKey = null;
    var waitingSeats = [];
    var staffRigs = [];
    var requestedDept = (function () {
        try { return new URLSearchParams(window.location.search).get('dept'); }
        catch (e) { return null; }
    })();
    var youToken = (function () {
        try { return new URLSearchParams(window.location.search).get('you'); }
        catch (e) { return null; }
    })();
    var requestedView = (function () {
        try { return new URLSearchParams(window.location.search).get('view'); }
        catch (e) { return null; }
    })();
    var embeddedMode = /[?&]embed=1(?:&|$)/.test(window.location.search);
    var overviewOnly = (function () {
        try { return new URLSearchParams(window.location.search).get('overview') === '1'; }
        catch (e) { return false; }
    })();
    var walk = { on: false, curve: null, u: 0 };
    var gameKeys = { w: false, a: false, s: false, d: false, shift: false };

    /* ---------------- mini-game: clickable people and soft props ---------- */
    var raycaster = new THREE.Raycaster();
    var pointerNdc = new THREE.Vector2();
    var pointerDown = null;
    var hoveredCharacter = null;
    var selectedCharacter = null;
    var score = 0;
    var combo = 0;
    var lastReactionAt = 0;
    var softProps = [];
    var hoverLabel = null;
    var helpCard = null;
    var moveGoal = null;
    var followTarget = null;
    var moveMarker = null;
    var floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    var FACILITY_NAMES = {
        pharmacy: 'Pharmacy', lab: 'Pathology Lab', billing: 'Billing', imaging: 'Imaging'
    };

    var COLORS = {
        wall: 0xf2f6fb,
        outer: 0xd9e4f0,
        glass: 0x9ed4ee,
        floor: 0xe4ebf4,
        corridor: 0xcfdae8,
        desk: 0xc9a97a,
        chair: 0x2f5f8f,
        metal: 0xb9c6d6
    };

    var DEPT_ICONS = {
        'General Medicine': 'fa-stethoscope',
        'Cardiology': 'fa-heart-pulse',
        'Dermatology': 'fa-hand-dots',
        'Ophthalmology': 'fa-eye',
        'Orthopaedics': 'fa-bone',
        'Paediatrics': 'fa-baby',
        'Neurology': 'fa-brain',
        'ENT': 'fa-ear-listen',
        'Pharmacy': 'fa-pills',
        'Pathology Lab': 'fa-flask',
        'Billing': 'fa-file-invoice-dollar',
        'Imaging': 'fa-x-ray'
    };

    /* One colour per department, so a room is recognisable from far away. */
    var DEPT_COLORS = {
        'General Medicine': 0x2f6fed,   // royal blue
        'Cardiology': 0xe0453c,         // red
        'Dermatology': 0xe08a2e,        // amber
        'Ophthalmology': 0x1f9d8f,      // teal
        'Orthopaedics': 0x7b5ea7,       // purple
        'Paediatrics': 0xe86ea8,        // pink
        'Neurology': 0x5a63c7,          // indigo
        'ENT': 0x2fa8d8,                // sky blue
        'Pharmacy': 0xc9a227,           // gold
        'Pathology Lab': 0x2f8f6b,      // green
        'Billing': 0x8a6fd1,            // violet
        'Imaging': 0x5b7f9e             // slate
    };
    var DEPT_FALLBACK_COLOR = 0x9fb2c8;

    function tintHex(hex, amount) {
        // amount 0 keeps the colour, 1 makes it white
        var r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
        r = Math.round(r + (255 - r) * amount);
        g = Math.round(g + (255 - g) * amount);
        b = Math.round(b + (255 - b) * amount);
        return (r << 16) | (g << 8) | b;
    }

    function colorToCss(hex) {
        return '#' + ('000000' + hex.toString(16)).slice(-6);
    }

    function departmentNameById(id) {
        var match = (stateData && stateData.departments ? stateData.departments : [])
            .filter(function (d) { return String(d.department_id) === String(id); })[0];
        return match ? match.name : null;
    }

    function roomColor(room) {
        if (!room) return DEPT_FALLBACK_COLOR;
        var name = room.name;
        if (room.department_id) {
            name = departmentNameById(room.department_id) || room.name;
        } else if (FACILITY_NAMES[room.key]) {
            name = FACILITY_NAMES[room.key];
        }
        return DEPT_COLORS[name] || DEPT_FALLBACK_COLOR;
    }

    /* GLB asset pack (static/models/hospital) ------------------------------ */
    var MODEL_ROOT = '/static/models/hospital/';
    var ROOM_MODELS = {
        1: '05_general_medicine/doctor_consultation_room.glb',
        2: '06_shared_medical_equipment/shared_medical_equipment.glb',
        3: '11_orthopaedics/physiotherapy_room.glb',
        4: '10_paediatrics/paediatric_baby_ward.glb',
        5: '05_general_medicine/patient_bed_bay.glb',
        6: '05_general_medicine/patient_consultation_room.glb',
        7: '05_general_medicine/patient_consultation_room.glb',
        8: '05_general_medicine/doctor_consultation_room.glb',
        pharmacy: '09_pharmacy/pharmacy_counter.glb',
        lab: '07_pathology_lab/pathology_laboratory.glb',
        billing: '04_reception/main_reception_counter.glb',
        imaging: '08_imaging/xray_imaging_room.glb'
    };
    var modelLoader = (window.THREE && THREE.GLTFLoader) ? new THREE.GLTFLoader() : null;
    var modelCache = {};
    var modelStats = { loaded: 0, failed: 0 };
    window.__mchModels = modelStats;

    // Room kits ship their own walls and doors. Remove those so the set fits
    // inside the building we already built from the backend map.
    var SHELL_RE = /(room|wall|floor|ceiling|door|window|sign|signage|booth|shell)/i;

    function pruneShell(root) {
        var remove = [];
        root.traverse(function (o) {
            if (o !== root && SHELL_RE.test(o.name || '')) remove.push(o);
        });
        remove.forEach(function (o) { if (o.parent) o.parent.remove(o); });
    }

    function fitModel(root, cx, cz, maxW, maxD, maxH) {
        var bounds = new THREE.Box3().setFromObject(root);
        var size = new THREE.Vector3();
        bounds.getSize(size);
        if (!size.x || !size.z) return false;
        var s = Math.min(maxW / size.x, maxD / size.z, maxH / size.y);
        root.scale.multiplyScalar(s);
        var box2 = new THREE.Box3().setFromObject(root);
        var centre = new THREE.Vector3();
        box2.getCenter(centre);
        root.position.x += cx - centre.x;
        root.position.z += cz - centre.z;
        root.position.y += -box2.min.y + 0.02;
        return true;
    }

    // Load room GLB kits two at a time, after the first frame is on screen, so
    // the page paints quickly and the network is not flooded.
    var modelQueue = [];
    var modelActive = 0;
    var modelQueueStarted = false;

    function enqueueModel(task) {
        modelQueue.push(task);
        if (modelQueueStarted) pumpModelQueue();
    }

    function pumpModelQueue() {
        while (modelActive < 2 && modelQueue.length) {
            var task = modelQueue.shift();
            modelActive++;
            task(function () {
                modelActive--;
                pumpModelQueue();
            });
        }
    }

    function startModelQueue() {
        if (modelQueueStarted) return;
        modelQueueStarted = true;
        setTimeout(pumpModelQueue, 250);
    }

    function loadModel(url, onReady, onFail) {
        if (!modelLoader) { if (onFail) onFail(); return; }
        if (modelCache[url]) { onReady(modelCache[url]); return; }
        modelLoader.load(url, function (gltf) {
            modelCache[url] = gltf.scene;
            onReady(gltf.scene);
        }, undefined, function () {
            modelStats.failed++;
            if (onFail) onFail();
        });
    }

    function placeRoomModel(room, a, b, url, fallback) {
        if (!modelLoader) { fallback(); return; }
        var cx = (a.x + b.x) / 2;
        var cz = (a.z + b.z) / 2;
        var w = Math.max(1.5, (b.x - a.x) * 0.86);
        var d = Math.max(1.5, (b.z - a.z) * 0.86);
        enqueueModel(function (done) {
            loadModel(url, function (source) {
                var root = source.clone(true);
                pruneShell(root);
                if (!fitModel(root, cx, cz, w, d, 2.6)) { fallback(); done(); return; }
                root.traverse(function (o) {
                    // Props only receive shadows: cheaper on integrated graphics.
                    if (o.isMesh) {
                        o.castShadow = false;
                        o.receiveShadow = true;
                        o.updateMatrix();
                        o.matrixAutoUpdate = false;
                    }
                });
                root.updateMatrixWorld(true);
                scene.add(root);
                modelStats.loaded++;
                done();
            }, function () { fallback(); done(); });
        });
    }

    /* ------------------------------------------------------------------ */
    /* helpers                                                             */
    /* ------------------------------------------------------------------ */

    function world(x, y) {
        return new THREE.Vector3((x - 500) * S, 0, (y - 350) * S);
    }

    function box(w, h, d, color, opts) {
        opts = opts || {};
        var material = opts.glass
            ? new THREE.MeshPhongMaterial({ color: color, transparent: true, opacity: 0.32, shininess: 90, specular: 0x9fd8ff })
            : new THREE.MeshLambertMaterial({ color: color });
        var mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
        mesh.castShadow = opts.cast !== false;
        mesh.receiveShadow = true;
        return mesh;
    }

    function add(mesh, x, y, z) {
        mesh.position.set(x, y, z);
        if (scene) scene.add(mesh);
        return mesh;
    }

    function signTexture(text, sub) {
        // Half-resolution plate: still sharp on screen and 4x lighter to upload.
        var canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = 128;
        var ctx = canvas.getContext('2d');
        ctx.scale(0.5, 0.5);

        var grad = ctx.createLinearGradient(0, 0, 0, 256);
        grad.addColorStop(0, '#1b4384');
        grad.addColorStop(1, '#0a1f48');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 1024, 256);

        // gold frame
        ctx.strokeStyle = '#e0b625';
        ctx.lineWidth = 10;
        ctx.strokeRect(8, 8, 1008, 240);

        // gold accent bar
        ctx.fillStyle = '#e0b625';
        ctx.fillRect(44, 178, 130, 8);

        // main room name: large, bold, high contrast
        var size = 104;
        ctx.font = '800 ' + size + 'px "Segoe UI", system-ui, sans-serif';
        while (ctx.measureText(text).width > 900 && size > 52) {
            size -= 4;
            ctx.font = '800 ' + size + 'px "Segoe UI", system-ui, sans-serif';
        }
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(text, 44, 120);

        if (sub) {
            ctx.shadowBlur = 4;
            ctx.font = '700 46px "Segoe UI", system-ui, sans-serif';
            ctx.fillStyle = '#ffd75e';
            ctx.fillText(String(sub).toUpperCase(), 192, 210);
        }

        var tex = new THREE.CanvasTexture(canvas);
        tex.anisotropy = 2;
        tex.minFilter = THREE.LinearFilter;
        return tex;
    }

    function signSprite(text, sub, widthMeters) {
        var key = text + '|' + sub;
        var tex = labelCache[key] || (labelCache[key] = signTexture(text, sub));
        var material = new THREE.SpriteMaterial({
            map: tex, transparent: true, depthWrite: false, depthTest: true
        });
        var sprite = new THREE.Sprite(material);
        var w = widthMeters || 4.6;
        sprite.scale.set(w, w * 0.25, 1);
        return sprite;
    }

    /* Polished hospital floor: white marble tiles with soft grey veining,
       a fine grout line and a faint satin sheen. */
    function floorTexture(kind) {
        var size = 512;
        var canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        var ctx = canvas.getContext('2d');
        ctx.scale(0.5, 0.5);
        var corridor = kind === 'corridor';
        var tile = corridor ? 128 : 128;
        var base = corridor ? '#c9d5e6' : '#e8eef7';

        for (var y = 0; y < size; y += tile) {
            for (var x = 0; x < size; x += tile) {
                var g = ctx.createLinearGradient(x, y, x + tile, y + tile);
                g.addColorStop(0, base);
                g.addColorStop(0.5, corridor ? '#bccbe0' : '#fbfdff');
                g.addColorStop(1, base);
                ctx.fillStyle = g;
                ctx.fillRect(x, y, tile, tile);

                // marble veining
                ctx.strokeStyle = corridor
                    ? 'rgba(120, 140, 170, 0.30)' : 'rgba(146, 164, 190, 0.32)';
                ctx.lineWidth = 1.4;
                ctx.beginPath();
                var vx = x + 10, vy = y + tile - 18;
                ctx.moveTo(vx, vy);
                for (var v = 0; v < 5; v++) {
                    vx += tile / 6;
                    vy -= tile / 7;
                    ctx.quadraticCurveTo(vx - 6, vy + 8, vx, vy);
                }
                ctx.stroke();
            }
        }

        ctx.strokeStyle = corridor ? 'rgba(88, 108, 140, 0.85)' : 'rgba(140, 156, 180, 0.85)';
        ctx.lineWidth = 2.5;
        for (var lx = 0; lx <= size; lx += tile) {
            ctx.beginPath(); ctx.moveTo(lx, 0); ctx.lineTo(lx, size); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(0, lx); ctx.lineTo(size, lx); ctx.stroke();
        }

        var tex = new THREE.CanvasTexture(canvas);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(corridor ? 9 : 16, corridor ? 12 : 11);
        tex.anisotropy = 4;
        return tex;
    }

    /* Wall finish: off-white panels with a skirting line. */
    function wallTexture() {
        var size = 256;
        var canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#f4f7fc';
        ctx.fillRect(0, 0, size, size);

        // large wall panels
        ctx.strokeStyle = 'rgba(190, 201, 218, 0.95)';
        ctx.lineWidth = 2;
        for (var x = 0; x <= size; x += 64) {
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, size); ctx.stroke();
        }
        // brushed handrail line
        ctx.fillStyle = '#e2e9f3';
        ctx.fillRect(0, 112, size, 6);
        ctx.fillStyle = '#d6e0ee';
        ctx.fillRect(0, 118, size, 2);
        // skirting board
        ctx.fillStyle = '#d9e2ef';
        ctx.fillRect(0, size - 40, size, 40);
        ctx.fillStyle = '#c8d4e4';
        ctx.fillRect(0, size - 40, size, 4);

        var tex = new THREE.CanvasTexture(canvas);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(3, 1);
        tex.anisotropy = 4;
        return tex;
    }

    /* ------------------------------------------------------------------ */
    /* A* pathfinding over the corridor graph                              */
    /* ------------------------------------------------------------------ */

    function buildAdjacency(graph) {
        var adj = {};
        Object.keys(graph.nodes).forEach(function (id) { adj[id] = []; });
        graph.edges.forEach(function (pair) {
            var a = pair[0], b = pair[1];
            if (!adj[a] || !adj[b]) return;
            var pa = graph.nodes[a], pb = graph.nodes[b];
            var dist = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
            adj[a].push({ node: b, cost: dist });
            adj[b].push({ node: a, cost: dist });
        });
        return adj;
    }

    function heuristic(graph, a, b) {
        var pa = graph.nodes[a], pb = graph.nodes[b];
        return Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
    }

    function aStar(graph, start, goal) {
        if (!graph.nodes[start] || !graph.nodes[goal]) return [];
        var adj = graph._adj || (graph._adj = buildAdjacency(graph));
        var open = [start];
        var came = {};
        var gScore = {};
        var fScore = {};
        gScore[start] = 0;
        fScore[start] = heuristic(graph, start, goal);

        while (open.length) {
            var best = 0;
            for (var i = 1; i < open.length; i++) {
                if (fScore[open[i]] < fScore[open[best]]) best = i;
            }
            var current = open.splice(best, 1)[0];
            if (current === goal) {
                var path = [current];
                while (came[path[0]] !== undefined) path.unshift(came[path[0]]);
                return path;
            }
            adj[current].forEach(function (edge) {
                var tentative = gScore[current] + edge.cost;
                if (gScore[edge.node] === undefined || tentative < gScore[edge.node]) {
                    came[edge.node] = current;
                    gScore[edge.node] = tentative;
                    fScore[edge.node] = tentative + heuristic(graph, edge.node, goal);
                    if (open.indexOf(edge.node) === -1) open.push(edge.node);
                }
            });
        }
        return [];
    }

    function routeFor(departmentId, laneOffset) {
        if (!stateData) return null;
        var graph = stateData.graph;
        var goal = graph.department_nodes[String(departmentId)];
        if (!goal) return null;
        var path = aStar(graph, graph.start, goal);
        if (!path.length) return null;

        var points = path.map(function (id) {
            var p = graph.nodes[id];
            return world(p[0], p[1]);
        });
        if (points.length > 1 && laneOffset) {
            var first = points[0];
            var second = points[1];
            var dx = second.x - first.x, dz = second.z - first.z;
            var len = Math.hypot(dx, dz) || 1;
            var nx = -dz / len, nz = dx / len;
            points[0] = first.clone().add(new THREE.Vector3(nx * laneOffset, 0, nz * laneOffset));
        }
        points.forEach(function (p) { p.y = 0.05; });
        var curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.02);
        return curve;
    }

    /* ------------------------------------------------------------------ */
    /* building                                                            */
    /* ------------------------------------------------------------------ */

    function addWall(mat, x1, z1, x2, z2, height, thickness) {
        var length = Math.hypot(x2 - x1, z2 - z1);
        if (length < 0.02) return;
        var mesh = new THREE.Mesh(new THREE.BoxGeometry(length, height, thickness || WALL_T), mat);
        mesh.position.set((x1 + x2) / 2, height / 2, (z1 + z2) / 2);
        mesh.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        scene.add(mesh);

        // Baseboard for depth
        var base = new THREE.Mesh(
            new THREE.BoxGeometry(length, 0.16, (thickness || WALL_T) + 0.05),
            new THREE.MeshLambertMaterial({ color: 0x9fb2c8 })
        );
        base.position.set((x1 + x2) / 2, 0.08, (z1 + z2) / 2);
        base.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
        scene.add(base);
    }

    function addChair(x, z, rotY, color) {
        var group = new THREE.Group();
        var seat = box(0.55, 0.1, 0.5, color || COLORS.chair, { cast: false });
        seat.position.y = 0.45;
        var cushion = box(0.53, 0.06, 0.48, 0xf7f9fd, { cast: false });
        cushion.position.y = 0.5;
        var back = box(0.55, 0.55, 0.09, color || COLORS.chair, { cast: false });
        back.position.set(0, 0.72, -0.22);
        var backPad = box(0.5, 0.5, 0.05, 0xf7f9fd, { cast: false });
        backPad.position.set(0, 0.72, -0.17);
        var legs = box(0.45, 0.42, 0.45, 0x94a3b8, { cast: false });
        legs.position.y = 0.22;
        group.add(seat, cushion, back, backPad, legs);
        group.position.set(x, 0, z);
        group.rotation.y = rotY || 0;
        scene.add(group);
        return group;
    }

    function addPlant(x, z) {
        var pot = box(0.4, 0.45, 0.4, 0x9a7b5f, { cast: false });
        pot.position.set(x, 0.22, z);
        var leaves = new THREE.Mesh(
            new THREE.SphereGeometry(0.42, 10, 8),
            new THREE.MeshLambertMaterial({ color: 0x3f8f5b })
        );
        leaves.position.set(x, 0.85, z);
        leaves.castShadow = true;
        scene.add(pot, leaves);
    }

    function addTree(x, z, scale) {
        var s = scale || 1;
        var trunk = box(0.35 * s, 1.4 * s, 0.35 * s, 0x6b4f35, { cast: false });
        trunk.position.set(x, 0.7 * s, z);
        var crown = new THREE.Mesh(
            new THREE.SphereGeometry(1.2 * s, 10, 8),
            new THREE.MeshLambertMaterial({ color: 0x2f7a4f })
        );
        crown.position.set(x, 2.1 * s, z);
        crown.castShadow = true;
        scene.add(trunk, crown);
    }

    /* Equipment that makes each department recognisable at a glance. */
    function addDeptExtras(deptId, cx, cz, w, d) {
        var northZ = cz - d / 2 + 0.35;

        if (deptId === 2) { // Cardiology: ECG cart and heart monitor
            add(box(0.9, 1.35, 0.6, 0xdfe9f5), cx - w * 0.28, 0.68, cz + d * 0.28);
            add(box(0.5, 0.36, 0.08, 0x101a26, { cast: false }), cx - w * 0.28, 1.45, cz + d * 0.28);
            add(box(0.5, 0.04, 0.34, 0x8f2b2b, { cast: false }), cx - w * 0.28, 0.9, cz + d * 0.28 - 0.3);
            add(box(0.7, 0.45, 0.08, 0x14202e, { cast: false }), cx + 0.6, 1.75, northZ);
            add(box(0.08, 0.08, 0.12, 0x2f7cf6, { cast: false }), cx + 0.6, 1.3, northZ + 0.05);
        } else if (deptId === 1) { // General Medicine: BP monitor and poster
            add(box(0.14, 1.6, 0.14, 0xb9c6d6), cx - w * 0.32, 0.8, cz + d * 0.3);
            add(box(0.42, 0.32, 0.24, 0x22303f, { cast: false }), cx - w * 0.32, 1.7, cz + d * 0.3);
            add(box(0.9, 0.55, 0.04, 0xe8f1fb, { cast: false }), cx + w * 0.3, 1.6, northZ);
        } else if (deptId === 6) { // Dermatology: examination lamp and stool
            var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.9, 8),
                new THREE.MeshLambertMaterial({ color: 0xb9c6d6 }));
            pole.position.set(cx + w * 0.3, 0.95, cz + d * 0.1);
            scene.add(pole);
            var head = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.3, 12),
                new THREE.MeshLambertMaterial({ color: 0xf7f3e6 }));
            head.position.set(cx + w * 0.3, 1.95, cz + d * 0.1);
            head.rotation.x = Math.PI;
            scene.add(head);
            add(box(0.5, 0.5, 0.5, 0x2f5f8f), cx + w * 0.18, 0.25, cz + d * 0.28);
        } else if (deptId === 8) { // Ophthalmology: vision chart and slit lamp
            add(box(0.75, 0.95, 0.05, 0xfdfbf4, { cast: false }), cx - w * 0.3, 1.65, northZ);
            add(box(0.6, 0.08, 0.05, 0x1e2a38, { cast: false }), cx - w * 0.3, 1.3, northZ + 0.03);
            add(box(0.7, 0.85, 0.55, 0xdbe6f2), cx + w * 0.3, 0.43, cz + d * 0.22);
            add(box(0.28, 0.22, 0.28, 0x22303f, { cast: false }), cx + w * 0.3, 1.0, cz + d * 0.22);
        } else if (deptId === 3) { // Orthopaedics: X-ray viewer and walking aids
            add(box(0.8, 1.05, 0.06, 0x1b2735, { cast: false }), cx - w * 0.3, 1.7, northZ);
            add(box(0.62, 0.86, 0.02, 0xdfeaf6, { cast: false }), cx - w * 0.3, 1.7, northZ + 0.04);
            [-1, 1].forEach(function (s) {
                var crutch = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.3, 6),
                    new THREE.MeshLambertMaterial({ color: 0x9aa9bb }));
                crutch.position.set(cx + w * 0.34 + s * 0.12, 0.65, cz + d * 0.25);
                crutch.rotation.z = s * 0.08;
                scene.add(crutch);
            });
        } else if (deptId === 4) { // Paediatrics: rug, toys and child chairs
            var rug = new THREE.Mesh(new THREE.CircleGeometry(1.1, 24),
                new THREE.MeshLambertMaterial({ color: 0xf6c453 }));
            rug.rotation.x = -Math.PI / 2;
            rug.position.set(cx, 0.06, cz + d * 0.18);
            scene.add(rug);
            [[-0.5, 0xd94f4f], [0, 0x3f8fda], [0.5, 0x3fb27f]].forEach(function (t) {
                add(box(0.3, 0.3, 0.3, t[1], { cast: false }), cx + t[0], 0.16, cz + d * 0.18);
            });
            add(box(0.9, 0.4, 0.4, 0xe07a7a), cx - w * 0.3, 0.2, cz + d * 0.3);
            add(box(0.45, 0.3, 0.45, 0x4f8fd4), cx + w * 0.28, 0.15, cz + d * 0.3);
            add(box(w * 0.5, 1.0, 0.05, 0xfde7c8, { cast: false }), cx, 1.85, northZ);
        } else if (deptId === 5) { // Neurology: EEG / monitoring stack
            add(box(1.0, 1.5, 0.55, 0xdfe9f5), cx + w * 0.3, 0.75, cz + d * 0.2);
            add(box(0.55, 0.4, 0.06, 0x101a26, { cast: false }), cx + w * 0.3, 1.5, cz + d * 0.2 - 0.3);
            add(box(0.7, 0.5, 0.06, 0x14202e, { cast: false }), cx - 0.4, 1.75, northZ);
        } else if (deptId === 7) { // ENT: examination chair and instrument cabinet
            add(box(0.95, 0.45, 1.6, 0x2f5f8f), cx + w * 0.26, 0.24, cz + d * 0.05);
            add(box(0.95, 0.9, 0.35, 0x2f5f8f), cx + w * 0.26, 0.72, cz - d * 0.28);
            add(box(0.8, 1.4, 0.5, 0xe6eef8), cx - w * 0.3, 0.7, cz + d * 0.22);
            add(box(0.08, 0.55, 0.08, 0xb9c6d6), cx + w * 0.26, 1.35, cz + d * 0.1);
        }
    }

    function addRoomFurniture(room, a, b) {
        var cx = (a.x + b.x) / 2;
        var cz = (a.z + b.z) / 2;
        var w = b.x - a.x;
        var d = b.z - a.z;

        if (room.department_id) {
            // Two consultation bays: desk, chairs, exam bed, monitor, curtain rail
            [-1, 1].forEach(function (side, bay) {
                var bx = cx + side * w * 0.2;
                var bz = cz - d * 0.05;
                add(box(2.0, 0.76, 0.9, COLORS.desk), bx, 0.38, bz - 1.1);
                add(box(0.55, 0.16, 0.9, 0x33465e, { cast: false }), bx, 1.17, bz - 1.1);
                add(box(0.5, 0.38, 0.1, 0x1d2836, { cast: false }), bx, 1.32, bz - 1.55);
                addChair(bx - 0.4, bz - 2.1, Math.PI);
                addChair(bx, bz - 0.1, Math.PI);
                add(box(0.95, 0.55, 2.0, 0xf4f8fd), bx + 1.9, 0.28, bz + 0.3);
                add(box(0.95, 0.14, 0.7, 0xeaf2fb, { cast: false }), bx + 1.9, 0.62, bz - 0.35);
                add(box(0.12, 2.0, 2.6, 0x9fd0ff, { glass: true, cast: false }), bx + 2.55, 1.0, bz + 0.2);
                add(box(1.1, 1.6, 0.45, 0xe6eef8), bx - 1.5, 0.8, bz + 1.0);
                var iv = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.04, 0.04, 1.7, 6),
                    new THREE.MeshLambertMaterial({ color: 0xb7c6d8 })
                );
                iv.position.set(bx + 1.3, 0.85, bz + 1.4);
                scene.add(iv);
            });
            add(box(w * 0.75, 0.45, 0.5, 0xe9f1fa), cx, 0.22, a.z + 0.55);
            add(box(0.5, 0.34, 0.08, 0x22303f, { cast: false }), cx - 1.2, 1.3, a.z + 0.75);
            addPlant(b.x - 0.7, a.z + 0.8);
            addPlant(a.x + 0.7, b.z - 0.8);
            addDeptExtras(room.department_id, cx, cz, w, d);
        } else if (room.key === 'pharmacy') {
            for (var i = 0; i < 3; i++) {
                add(box(0.7, 1.9, 2.4, 0xdbe6f2), a.x + 1.0 + i * 1.2, 0.95, cz);
            }
            add(box(2.4, 1.0, 0.8, COLORS.desk), cx, 0.5, cz + d * 0.3);
            addChair(cx, cz + d * 0.3 - 1.0, 0);
        } else if (room.key === 'lab') {
            add(box(2.2, 0.9, 0.9, 0xd7e7e2), cx, 0.45, cz - 0.4);
            add(box(1.0, 0.6, 0.7, 0xbfd8d1), a.x + 1.1, 0.3, b.z - 1.1);
            add(box(0.4, 1.5, 0.4, 0xb6cfc8), b.x - 0.8, 0.75, a.z + 0.8);
            addChair(cx - 0.4, cz + 0.9, Math.PI);
        } else if (room.key === 'billing') {
            add(box(2.6, 1.05, 0.7, COLORS.desk), cx, 0.52, cz + 1.1);
            addChair(cx - 0.6, cz + 1.9, Math.PI);
            addChair(cx + 0.6, cz + 1.9, Math.PI);
            add(box(0.6, 1.7, 0.5, 0xdbe4ee), b.x - 0.8, 0.85, a.z + 0.7);
        } else if (room.key === 'imaging') {
            add(box(1.2, 0.6, 2.6, 0xeef4fb), cx, 0.3, cz);
            var ring = new THREE.Mesh(
                new THREE.TorusGeometry(1.05, 0.22, 10, 24),
                new THREE.MeshLambertMaterial({ color: 0xe4eef8 })
            );
            ring.position.set(cx, 1.25, cz - 1.5);
            ring.rotation.y = Math.PI / 2;
            ring.castShadow = true;
            scene.add(ring);
            add(box(0.5, 1.2, 0.6, 0xb9c9da), b.x - 0.8, 0.6, b.z - 0.8);
        }
    }

    function buildBuilding() {
        buildingGroup = new THREE.Group();
        scene.add(buildingGroup);

        // Site
        var grass = new THREE.Mesh(
            new THREE.PlaneGeometry(320, 320),
            new THREE.MeshLambertMaterial({ color: 0x2c4a37 })
        );
        grass.rotation.x = -Math.PI / 2;
        grass.position.y = -0.12;
        grass.receiveShadow = true;
        scene.add(grass);

        var forecourt = new THREE.Mesh(
            new THREE.PlaneGeometry(120, 26),
            new THREE.MeshLambertMaterial({ color: 0x4b5563 })
        );
        forecourt.rotation.x = -Math.PI / 2;
        forecourt.position.set(0, -0.08, 45);
        scene.add(forecourt);

        // Slab
        var slab = box(97, 0.5, 67, 0xc9d6e5, { cast: false });
        slab.position.set(0, -0.25, 0);
        scene.add(slab);

        // Floor - polished marble tiles with a soft satin sheen
        var floor = new THREE.Mesh(
            new THREE.PlaneGeometry(96, 66),
            new THREE.MeshPhongMaterial({
                map: floorTexture(), shininess: 26, specular: 0x93a8c4
            })
        );
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = 0.01;
        floor.receiveShadow = true;
        scene.add(floor);

        var corridorMat = new THREE.MeshPhongMaterial({
            map: floorTexture('corridor'), shininess: 38, specular: 0x99aec8
        });
        [
            [468, 40, 64, 620], [40, 258, 428, 62], [532, 258, 428, 62],
            [40, 428, 428, 62], [532, 428, 428, 62]
        ].forEach(function (c) {
            var plane = new THREE.Mesh(new THREE.PlaneGeometry(c[2] * S, c[3] * S), corridorMat);
            var corner = world(c[0], c[1]);
            plane.rotation.x = -Math.PI / 2;
            plane.position.set(corner.x + (c[2] * S) / 2, 0.02, corner.z + (c[3] * S) / 2);
            plane.receiveShadow = true;
            scene.add(plane);
        });

        var sharedWallTex = wallTexture();
        var wallMat = new THREE.MeshLambertMaterial({ map: sharedWallTex, color: 0xffffff });
        var outerMat = new THREE.MeshPhongMaterial({
            color: COLORS.outer, shininess: 14, specular: 0x8fa3bb
        });
        var glassMat = new THREE.MeshPhongMaterial({
            color: COLORS.glass, transparent: true, opacity: 0.3, shininess: 100, specular: 0xffffff
        });

        // Outer shell + entrance opening
        var outer = { x1: world(18, 0).x, x2: world(982, 0).x, z1: world(0, 18).z, z2: world(0, 682).z };
        var doorX = world(500, 0).x;
        addWall(outerMat, outer.x1, outer.z1, outer.x2, outer.z1, 4.4, 0.45);
        addWall(outerMat, outer.x1, outer.z2, doorX - 1.9, outer.z2, 4.4, 0.45);
        addWall(outerMat, doorX + 1.9, outer.z2, outer.x2, outer.z2, 4.4, 0.45);
        addWall(outerMat, outer.x1, outer.z1, outer.x1, outer.z2, 4.4, 0.45);
        addWall(outerMat, outer.x2, outer.z1, outer.x2, outer.z2, 4.4, 0.45);

        // Entrance glass doors with brass frames and handles
        var brass = new THREE.MeshPhongMaterial({ color: 0xc9a227, shininess: 90, specular: 0xfff1c4 });
        [-1.85, 1.85].forEach(function (dx2) {
            var leaf = box(1.75, 2.6, 0.12, COLORS.glass, { glass: true, cast: false });
            leaf.position.set(doorX + dx2, 1.3, outer.z2);
            scene.add(leaf);
        });
        [[doorX - 1.95, 2.65], [doorX + 1.95, 2.65], [doorX, 2.62]].forEach(function (p, i) {
            var bar = i === 2
                ? box(4.0, 0.1, 0.16, 0xc9a227, { cast: false })
                : box(0.1, 2.65, 0.16, 0xc9a227, { cast: false });
            bar.position.set(p[0], p[1], outer.z2);
            scene.add(bar);
        });
        [-0.35, 0.35].forEach(function (hx) {
            var handle = box(0.05, 0.7, 0.05, 0xd9b95a, { cast: false });
            handle.position.set(doorX + hx, 1.15, outer.z2 + 0.12);
            scene.add(handle);
        });

        // Windows
        for (var wx = -40; wx <= 40; wx += 10) {
            [outer.z1 + 0.25, outer.z2 - 0.25].forEach(function (z) {
                var win = box(3.0, 1.6, 0.12, COLORS.glass, { glass: true, cast: false });
                win.position.set(wx, 2.3, z);
                scene.add(win);
            });
        }
        for (var wz = -24; wz <= 24; wz += 10) {
            [outer.x1 + 0.25, outer.x2 - 0.25].forEach(function (x) {
                var win2 = box(0.12, 1.6, 3.0, COLORS.glass, { glass: true, cast: false });
                win2.position.set(x, 2.3, wz);
                scene.add(win2);
            });
        }

        // Facade bands: white stone sill band and a thin gold line
        var frontBand = box(96.4, 0.35, 0.2, 0xf4f7fc, { cast: false });
        frontBand.position.set(0, 3.35, outer.z2 + 0.1);
        scene.add(frontBand);
        var goldBand = box(96.4, 0.07, 0.22, 0xc9a227, { cast: false });
        goldBand.position.set(0, 4.2, outer.z2 + 0.12);
        scene.add(goldBand);
        [outer.x1, outer.x2].forEach(function (bx) {
            var sideBand = box(0.2, 0.35, 66.4, 0xf4f7fc, { cast: false });
            sideBand.position.set(bx, 3.35, 0);
            scene.add(sideBand);
        });

        // Corridor cove lighting for a brighter clinical interior
        var coveMat = new THREE.MeshLambertMaterial({
            color: 0xf6fbff, emissive: 0xe8f2ff, emissiveIntensity: 0.9
        });
        [-2.7, 2.7].forEach(function (cx3) {
            var cove = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 58), coveMat);
            cove.position.set(cx3, 2.74, 0);
            scene.add(cove);
        });

        // Rooms
        (stateData.rooms || []).forEach(function (room) {
            var a = world(room.x, room.y);
            var b = world(room.x + room.w, room.y + room.h);
            var gapX = world(room.door_x, 0).x;
            var half = 1.4;

            var deptHex = roomColor(room);
            var roomWallMat = new THREE.MeshLambertMaterial({
                map: sharedWallTex, color: tintHex(deptHex, 0.7)
            });
            var tint = new THREE.Mesh(
                new THREE.PlaneGeometry(Math.max(0.6, (b.x - a.x) - 0.3), Math.max(0.6, (b.z - a.z) - 0.3)),
                new THREE.MeshLambertMaterial({ color: deptHex, transparent: true, opacity: 0.42 })
            );
            tint.rotation.x = -Math.PI / 2;
            tint.position.set((a.x + b.x) / 2, 0.014, (a.z + b.z) / 2);
            tint.receiveShadow = true;
            scene.add(tint);

            var topOpen = room.door === 'top';
            var bottomOpen = room.door === 'bottom';

            if (topOpen) {
                addWall(roomWallMat, a.x, a.z, gapX - half, a.z, WALL_H);
                addWall(roomWallMat, gapX + half, a.z, b.x, a.z, WALL_H);
            } else {
                addWall(roomWallMat, a.x, a.z, b.x, a.z, WALL_H);
            }

            if (bottomOpen) {
                addWall(roomWallMat, a.x, b.z, gapX - half, b.z, WALL_H);
                addWall(roomWallMat, gapX + half, b.z, b.x, b.z, WALL_H);
            } else {
                addWall(roomWallMat, a.x, b.z, b.x, b.z, WALL_H);
            }

            addWall(roomWallMat, a.x, a.z, a.x, b.z, WALL_H);
            addWall(roomWallMat, b.x, a.z, b.x, b.z, WALL_H);

            // Glass door inside the opening
            var doorZ = bottomOpen ? b.z : a.z;
            var glassDoor = box(half * 1.9, 2.2, 0.09, COLORS.glass, { glass: true, cast: false });
            glassDoor.position.set(gapX, 1.1, doorZ);
            scene.add(glassDoor);

            // Brushed-steel door frame
            var frameMat = new THREE.MeshPhongMaterial({ color: 0xa9b6c6, shininess: 70, specular: 0xe9f2ff });
            [-1, 1].forEach(function (s) {
                var jamb = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.3, WALL_T + 0.06), frameMat);
                jamb.position.set(gapX + s * (half * 0.95), 1.15, doorZ);
                scene.add(jamb);
            });
            var header = new THREE.Mesh(new THREE.BoxGeometry(half * 1.9 + 0.2, 0.1, WALL_T + 0.06), frameMat);
            header.position.set(gapX, 2.25, doorZ);
            scene.add(header);

            var lintel = box(half * 2 + 0.3, WALL_H - 2.2, 0.24, 0xe3ebf5, { cast: false });
            lintel.position.set(gapX, (WALL_H + 2.2) / 2, doorZ);
            scene.add(lintel);

            // Department colour band on the door header
            var doorBand = box(half * 2 + 0.36, 0.18, 0.28, deptHex, { cast: false });
            doorBand.position.set(gapX, 2.58, doorZ);
            scene.add(doorBand);

            // Department colour stripe along the floor edge of the room
            var edgeStripe = new THREE.Mesh(
                new THREE.PlaneGeometry(Math.max(0.6, (b.x - a.x) - 0.5), 0.22),
                new THREE.MeshBasicMaterial({ color: deptHex })
            );
            edgeStripe.rotation.x = -Math.PI / 2;
            edgeStripe.position.set((a.x + b.x) / 2, 0.02, topOpen ? a.z + 0.22 : b.z - 0.22);
            scene.add(edgeStripe);

            // Signboard above the door
            var sub = room.room ? 'Room ' + room.room + ' · ' + room.wing : room.wing;
            var sprite = signSprite(room.name, sub, 8.8);
            sprite.userData.dept = room.name;
            sprite.position.set(gapX, WALL_H + 1.1, doorZ + (bottomOpen ? -0.2 : 0.2));
            scene.add(sprite);

            var modelPath = ROOM_MODELS[room.department_id || room.key];
            if (modelPath) {
                placeRoomModel(room, a, b, MODEL_ROOT + modelPath, function () {
                    addRoomFurniture(room, a, b);
                });
            } else {
                addRoomFurniture(room, a, b);
            }
        });

        // Reception - white marble counter with royal blue face and gold trim
        var deskX = world(500, 0).x;
        var deskZ = world(0, 590).z;
        var counterBody = box(7.4, 1.02, 1.3, 0x14305e, { cast: true });
        counterBody.position.set(deskX, 0.51, deskZ);
        scene.add(counterBody);

        var counterTop = new THREE.Mesh(
            new THREE.BoxGeometry(7.9, 0.14, 1.7),
            new THREE.MeshPhongMaterial({ color: 0xf7f9fd, shininess: 90, specular: 0xffffff })
        );
        counterTop.position.set(deskX, 1.09, deskZ);
        counterTop.castShadow = true;
        scene.add(counterTop);

        var goldTrim = box(7.5, 0.07, 1.34, 0xc9a227, { cast: false });
        goldTrim.position.set(deskX, 1.0, deskZ);
        scene.add(goldTrim);

        var backWall = box(7.4, 2.5, 0.16, 0x0c2250, { cast: false });
        backWall.position.set(deskX, 1.25, deskZ - 1.7);
        scene.add(backWall);
        var backLogo = signSprite('MEDICARE AI', 'Reception', 4.6);
        backLogo.position.set(deskX, 1.95, deskZ - 1.58);
        scene.add(backLogo);

        [-2.2, 0, 2.2].forEach(function (mx) {
            var monitor = box(0.62, 0.38, 0.08, 0x101a26, { cast: false });
            monitor.position.set(deskX + mx, 1.42, deskZ - 0.35);
            scene.add(monitor);
            var stem = box(0.16, 0.1, 0.12, 0xb9c6d6, { cast: false });
            stem.position.set(deskX + mx, 1.22, deskZ - 0.35);
            scene.add(stem);
        });

        var receptionSign = signSprite('RECEPTION', 'Ground floor', 4.0);
        receptionSign.position.set(deskX, 2.7, deskZ + 0.5);
        scene.add(receptionSign);

        // Entrance canopy, cross and brand board
        var frontZ = world(0, 682).z;
        var canopy = box(11, 0.3, 4.2, 0xe6eef8);
        canopy.position.set(0, 3.7, frontZ + 2.2);
        scene.add(canopy);
        var canopyEdge = box(11.2, 0.22, 0.25, 0xc9a227, { cast: false });
        canopyEdge.position.set(0, 3.55, frontZ + 4.35);
        scene.add(canopyEdge);

        // Entrance steps
        for (var st = 0; st < 3; st++) {
            var step = box(13 - st * 1.1, 0.16, 0.9, 0xe8eef6, { cast: false });
            step.position.set(0, 0.08 + (2 - st) * 0.16, frontZ + 5.0 + st * 0.85);
            scene.add(step);
        }
        var posts = [-4.8, 4.8];
        posts.forEach(function (px) {
            var post = box(0.28, 3.6, 0.28, 0xd7e3f1);
            post.position.set(px, 1.8, frontZ + 4.2);
            scene.add(post);
        });
        var crossV = box(0.75, 2.2, 0.22, 0xe11d48);
        crossV.name = 'entranceCross';
        crossV.position.set(0, 5.4, frontZ + 0.3);
        var crossH = box(2.2, 0.75, 0.22, 0xe11d48);
        crossH.name = 'entranceCrossH';
        crossH.position.set(0, 5.4, frontZ + 0.3);
        scene.add(crossV, crossH);
        var brand = signSprite('MediCare AI', 'Hospital', 7.5);
        brand.name = 'entranceBrand';
        brand.position.set(0, 4.6, frontZ - 0.2);
        scene.add(brand);

        // Patient waiting lounge: two rows of seats either side of the entrance
        // aisle. The same seats are used by the animated patients.
        buildWaitingLounge();

        // Plants inside and trees outside
        [[world(440, 0).x, world(0, 560).z], [world(560, 0).x, world(0, 560).z],
         [world(60, 0).x, world(0, 650).z], [world(940, 0).x, world(0, 650).z]].forEach(function (p) {
            addPlant(p[0], p[1]);
        });
        for (var tx = -70; tx <= 70; tx += 18) {
            addTree(tx, 62, 1.1);
            addTree(tx, -50, 0.9);
        }

        // Ambulance bay marking and vehicle
        var bay = new THREE.Mesh(
            new THREE.PlaneGeometry(12, 8),
            new THREE.MeshLambertMaterial({ color: 0x3c4757 })
        );
        bay.rotation.x = -Math.PI / 2;
        bay.position.set(world(760, 0).x, -0.05, world(0, 700).z);
        scene.add(bay);

        buildExterior(world(0, 700).z + 10);
        buildRoof(frontZ);
        buildStaff();
        addCeilingLights();
    }

    /* Outside the building: parking, paths, boundary wall, lamps, ambulance. */
    function buildExterior(frontRow) {
        var asphalt = new THREE.MeshLambertMaterial({ color: 0x3d4655 });
        var parking = new THREE.Mesh(new THREE.PlaneGeometry(64, 20), asphalt);
        parking.rotation.x = -Math.PI / 2;
        parking.position.set(0, -0.06, frontRow + 14);
        scene.add(parking);

        for (var px = -28; px <= 28; px += 7) {
            var stripe = box(0.12, 0.02, 5, 0xdfe7f1, { cast: false });
            stripe.position.set(px, -0.03, frontRow + 10);
            scene.add(stripe);
        }

        var carColors = [0x8fa4bd, 0xb34a4a, 0x2f4f7a, 0xd7dde6];
        [-24, -17, 3, 17].forEach(function (cx2, i) {
            var car = new THREE.Group();
            var body = box(3.4, 1.0, 1.7, carColors[i]);
            var cabin = box(1.9, 0.7, 1.55, 0x1c2735);
            cabin.position.y = 1.0;
            car.add(body, cabin);
            car.position.set(cx2, 0.5, frontRow + 10);
            scene.add(car);
        });

        // Walkway from the car park to the entrance
        var path = new THREE.Mesh(new THREE.PlaneGeometry(6, 26),
            new THREE.MeshLambertMaterial({ color: 0xcbd5e1 }));
        path.rotation.x = -Math.PI / 2;
        path.position.set(0, -0.04, frontRow + 2);
        scene.add(path);

        // Landscaped planters beside the entrance
        [-9.5, 9.5].forEach(function (px2) {
            var planter = box(3.4, 0.65, 1.6, 0xb9c7d6);
            planter.position.set(px2, 0.32, frontRow + 3.2);
            scene.add(planter);
            var hedge = box(3.1, 0.55, 1.35, 0x2f6b4a, { cast: false });
            hedge.position.set(px2, 0.9, frontRow + 3.2);
            scene.add(hedge);
        });

        // Ambulance from the GLB pack, with a simple box fallback.
        var ambX = world(760, 0).x;
        var ambZ = world(0, 700).z;
        function ambulanceFallback() {
            var amb = new THREE.Group();
            amb.add(box(5.4, 1.5, 2.2, 0xf7f9fc));
            var cab = box(1.7, 1.15, 2.05, 0xeef3f9);
            cab.position.set(3.2, 0.1, 0);
            var band = box(5.45, 0.32, 2.25, 0xd62839, { cast: false });
            band.position.y = 0.15;
            var light = box(0.7, 0.18, 0.4, 0x2f7cf6, { cast: false });
            light.position.y = 1.62;
            amb.add(cab, band, light);
            amb.position.set(ambX, 0.9, ambZ);
            amb.rotation.y = Math.PI / 2;
            scene.add(amb);
        }
        loadModel('/static/models/new/car-kit-ambulance.glb', function (source) {
            var root = source.clone(true);
            var holder = new THREE.Group();
            holder.add(root);
            holder.rotation.y = Math.PI / 2;
            if (!fitModel(holder, ambX, ambZ, 8, 4, 3.5)) { ambulanceFallback(); return; }
            root.traverse(function (o) { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
            scene.add(holder);
            modelStats.loaded++;
        }, ambulanceFallback);

        // Boundary wall
        var wallMat = new THREE.MeshLambertMaterial({ color: 0xb9c7d6 });
        addWall(wallMat, -120, frontRow + 26, -70, frontRow + 26, 1.4, 0.4);
        addWall(wallMat, 70, frontRow + 26, 120, frontRow + 26, 1.4, 0.4);
        addWall(wallMat, -120, frontRow + 26, -120, -40, 1.4, 0.4);
        addWall(wallMat, 120, frontRow + 26, 120, -40, 1.4, 0.4);

        // Exterior lamp posts
        var lampMat = new THREE.MeshLambertMaterial({ color: 0x8ea2b8 });
        var glowMat = new THREE.MeshLambertMaterial({ color: 0xfff4cf, emissive: 0xfff4cf, emissiveIntensity: 0.6 });
        [-30, -10, 10, 30].forEach(function (lx) {
            var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 5, 8), lampMat);
            pole.position.set(lx, 2.5, frontRow + 20);
            scene.add(pole);
            var head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), glowMat);
            head.position.set(lx, 5.05, frontRow + 20);
            scene.add(head);
        });
    }

    /* Removable roof: hidden for isometric, top and walkthrough views. */
    function buildRoof(frontZ) {
        roofGroup = new THREE.Group();
        var roofMat = new THREE.MeshLambertMaterial({ color: 0xdde7f2 });
        var trimMat = new THREE.MeshLambertMaterial({ color: 0x8fa3ba });

        var roof = box(97, 0.4, 67, 0xdde7f2, { cast: false });
        roof.position.set(0, 4.75, 0);
        roofGroup.add(roof);

        var edge = box(98, 0.55, 68, 0x8fa3ba, { cast: false });
        edge.position.set(0, 4.5, 0);
        roofGroup.add(edge);

        // Rooftop plant (air handling units and vents)
        [[-26, -12], [-10, -18], [14, -8], [28, 6]].forEach(function (p) {
            var unit = box(4.2, 1.4, 3.4, 0xc4d2e2);
            unit.position.set(p[0], 5.7, p[1]);
            roofGroup.add(unit);
        });

        // Entrance courtyard trim so the front elevation reads clearly
        var top = box(11, 0.25, 3.6, 0xf2f6fb, { cast: false });
        top.position.set(0, 3.95, frontZ + 1.2);
        roofGroup.add(top);

        scene.add(roofGroup);
        roofGroup.visible = false;
    }

    function setRoofVisible(visible) {
        if (roofGroup) roofGroup.visible = visible;
    }

    /* Receptionist, a doctor per clinical room and nurses patrolling. */
    function buildStaff() {
        staffGroup = new THREE.Group();
        staffRigs = [];

        // Receptionist sits behind the desk and turns to greet arrivals.
        addChair(world(500, 0).x, world(0, 574).z, 0, 0x1e3a66);
        var receptionist = makeHuman({ role: 'receptionist', seed: 31 });
        receptionist.group.position.set(world(500, 0).x, 0, world(0, 574).z);
        receptionist.group.rotation.y = 0; // face the arriving patients (south)
        staffGroup.add(receptionist.group);
        staffRigs.push({
            rig: receptionist,
            mode: 'seated',
            behaviour: 'look',
            idleT: Math.random() * 8,
            behaviourTimer: 4
        });

        // One doctor standing behind the desk in every clinical room.
        (stateData.rooms || []).forEach(function (room) {
            if (!room.department_id) return;
            var a = world(room.x, room.y);
            var b = world(room.x + room.w, room.y + room.h);
            var cx = (a.x + b.x) / 2;
            var cz = (a.z + b.z) / 2;
            var w = b.x - a.x;
            var d = b.z - a.z;

            var doc = makeHuman({ role: 'doctor', seed: room.department_id * 53 });
            doc.group.position.set(cx - w * 0.2, 0, cz - d * 0.05 - 2.05);
            doc.group.rotation.y = 0; // face the patient chair
            staffGroup.add(doc.group);
            staffRigs.push({
                rig: doc,
                mode: 'standing',
                behaviour: 'talk',
                idleT: Math.random() * 6,
                behaviourTimer: 4
            });
        });

        // Two nurses walking the main corridor, one in each direction.
        [-1, 1].forEach(function (side, i) {
            var nurse = makeHuman({ role: 'nurse', seed: 91 + i * 7 });
            staffGroup.add(nurse.group);
            var lane = side * 1.25;
            var curve = new THREE.CatmullRomCurve3([
                new THREE.Vector3(lane, 0.05, 25.5),
                new THREE.Vector3(lane, 0.05, -22),
                new THREE.Vector3(-lane, 0.05, -22),
                new THREE.Vector3(-lane, 0.05, 25.5)
            ], true, 'catmullrom', 0.02);
            staffRigs.push({
                rig: nurse,
                mode: 'walk',
                curve: curve,
                length: curve.getLength() || 1,
                progress: i * 0.45,
                phase: Math.random() * Math.PI * 2
            });
        });

        scene.add(staffGroup);
    }

    function updateStaff(dt) {
        staffRigs.forEach(function (s) {
            s.idleT = (s.idleT || 0) + dt;
            if (s.curve) {
                s.progress = (s.progress + (dt * 0.85 * speed) / s.length) % 1;
                var p = s.curve.getPointAt(s.progress);
                var t = s.curve.getTangentAt(s.progress);
                s.rig.group.position.set(p.x, 0, p.z);
                s.rig.group.rotation.y = Math.atan2(t.x, t.z);
                s.phase += dt * 6.6 * speed;
                poseWalk(s.rig, s.phase);
            } else if (s.mode === 'seated') {
                poseSit(s.rig, s.idleT, s.behaviour || 'look');
            } else {
                poseStand(s.rig, s.idleT, s.behaviour || 'look');
            }
        });
    }

    /* Ceiling light panels inside each room and along the corridor. */
    function addCeilingLights() {
        var mat = new THREE.MeshLambertMaterial({ color: 0xf6fbff, emissive: 0xdfefff, emissiveIntensity: 0.7 });
        (stateData.rooms || []).forEach(function (room) {
            var a = world(room.x, room.y);
            var b = world(room.x + room.w, room.y + room.h);
            [-0.25, 0.25].forEach(function (k) {
                var light = box((b.x - a.x) * 0.4, 0.06, 0.5, 0xf6fbff, { cast: false });
                light.material = mat;
                light.position.set((a.x + b.x) / 2 + (b.x - a.x) * k, 2.72, (a.z + b.z) / 2);
                scene.add(light);
            });
        });
        for (var z = -30; z <= 30; z += 8) {
            var lamp = box(0.5, 0.06, 2.4, 0xf6fbff, { cast: false });
            lamp.material = mat;
            lamp.position.set(0, 2.72, z);
            scene.add(lamp);
        }
    }

    /* ------------------------------------------------------------------ */
    /* people: articulated humans with believable behaviour                */
    /* ------------------------------------------------------------------ */

    var SKIN_TONES = [0xf7d7bd, 0xf1c9a5, 0xe3b08c, 0xc98f68, 0xa8704b, 0x7d4f32, 0x5c3a24];
    var HAIR_COLORS = [0x1b1310, 0x2b1b12, 0x3c2818, 0x5c3d26, 0x8a6a45, 0x3a3330, 0x111111];
    var SHIRT_COLORS = [0x2f6fed, 0x1f9d8f, 0x8b5cf6, 0xd97706, 0xdb2777, 0x0ea5e9,
                        0x475569, 0xb45309, 0x0f766e, 0x6d28d9, 0x9f1239];
    var PANTS_COLORS = [0x2b3a52, 0x374151, 0x4b5563, 0x1f2937, 0x334155, 0x3f3f46];
    var SHOE_COLORS = [0x1f2937, 0x111827, 0x3f3f46, 0x292524];

    var _solidCache = {};
    function solid(color) {
        var key = 'c' + color;
        return _solidCache[key] || (_solidCache[key] = new THREE.MeshLambertMaterial({ color: color }));
    }

    function pick(list) {
        return list[(Math.random() * list.length) | 0];
    }

    /* A jointed low-poly human: pelvis, spine, neck, head, two arms with
       elbows and two legs with knees. Faces, hair, skin tone and clothing
       vary so the waiting room reads as a crowd, not clones. */
    function makeHuman(options) {
        options = options || {};
        var role = options.role || 'visitor';
        var skin = solid(options.skin || pick(SKIN_TONES));
        var hairMat = solid(pick(HAIR_COLORS));

        var shirt, pants, shoe;
        if (role === 'doctor') {
            shirt = solid(0xeef6ff);
            pants = solid(0x293b52);
            shoe = solid(0x1f2937);
        } else if (role === 'nurse') {
            shirt = solid(0x2a9d8f);
            pants = solid(0x23887c);
            shoe = solid(0x1f6f66);
        } else if (role === 'receptionist') {
            shirt = solid(0x153a6b);
            pants = solid(0x1f2937);
            shoe = solid(0x111827);
        } else {
            shirt = solid(pick(SHIRT_COLORS));
            pants = solid(pick(PANTS_COLORS));
            shoe = solid(pick(SHOE_COLORS));
        }

        var group = new THREE.Group();

        /* hips + legs --------------------------------------------------- */
        var hips = new THREE.Group();
        hips.position.y = 0.94;
        group.add(hips);

        var pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.20, 0.23), pants);
        pelvis.position.y = -0.04;
        pelvis.castShadow = true;
        hips.add(pelvis);

        function buildLeg(side) {
            var hip = new THREE.Group();
            hip.position.set(side * 0.105, -0.05, 0);
            hips.add(hip);
            var thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.077, 0.06, 0.44, 10), pants);
            thigh.position.y = -0.22;
            thigh.castShadow = true;
            hip.add(thigh);
            var knee = new THREE.Group();
            knee.position.y = -0.44;
            hip.add(knee);
            var shin = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.044, 0.42, 10), pants);
            shin.position.y = -0.21;
            shin.castShadow = true;
            knee.add(shin);
            var foot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.25), shoe);
            foot.position.set(0, -0.435, 0.055);
            foot.castShadow = true;
            knee.add(foot);
            return { hip: hip, knee: knee, foot: foot };
        }
        var legL = buildLeg(-1), legR = buildLeg(1);

        /* torso --------------------------------------------------------- */
        var spine = new THREE.Group();
        spine.position.y = 0.08;
        hips.add(spine);

        var waist = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.225, 0.18, 12), pants);
        waist.position.y = 0.02;
        waist.scale.z = 0.72;
        waist.castShadow = true;
        spine.add(waist);

        var torso = new THREE.Mesh(new THREE.CylinderGeometry(0.245, 0.205, 0.48, 16), shirt);
        torso.position.y = 0.27;
        torso.scale.z = 0.66;
        torso.castShadow = true;
        spine.add(torso);

        var shoulders = new THREE.Mesh(new THREE.SphereGeometry(0.245, 16, 10), shirt);
        shoulders.position.y = 0.49;
        shoulders.scale.set(1, 0.5, 0.68);
        shoulders.castShadow = true;
        spine.add(shoulders);

        var neck = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.072, 0.10, 10), skin);
        neck.position.y = 0.56;
        spine.add(neck);

        /* head ---------------------------------------------------------- */
        var headPivot = new THREE.Group();
        headPivot.position.y = 0.63;
        spine.add(headPivot);

        var head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 18, 16), skin);
        head.scale.set(0.9, 1.08, 0.95);
        head.position.y = 0.07;
        head.castShadow = true;
        headPivot.add(head);

        var jaw = new THREE.Mesh(new THREE.SphereGeometry(0.105, 12, 10), skin);
        jaw.scale.set(1.06, 0.72, 0.92);
        jaw.position.set(0, 0.0, 0.025);
        headPivot.add(jaw);

        [-1, 1].forEach(function (s) {
            var ear = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), skin);
            ear.scale.set(0.55, 1, 0.8);
            ear.position.set(s * 0.142, 0.07, 0);
            headPivot.add(ear);

            var eye = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 8), solid(0x161616));
            eye.position.set(s * 0.055, 0.085, 0.133);
            headPivot.add(eye);

            var brow = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.008, 0.012), hairMat);
            brow.position.set(s * 0.056, 0.112, 0.138);
            headPivot.add(brow);
        });

        var nose = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.055, 8), skin);
        nose.rotation.x = Math.PI / 2;
        nose.position.set(0, 0.055, 0.15);
        headPivot.add(nose);

        var mouth = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.012, 0.012), solid(0xa9605a));
        mouth.position.set(0, 0.0, 0.145);
        headPivot.add(mouth);

        // hair styles: short, long, bun, bald
        var style = (Math.random() * 4) | 0;
        if ((role === 'doctor' || role === 'nurse' || role === 'receptionist') && style === 3) {
            style = 0;
        }
        if (style !== 3) {
            var hair = new THREE.Mesh(
                new THREE.SphereGeometry(0.163, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), hairMat);
            hair.scale.set(0.95, 1.07, 1);
            hair.position.y = 0.075;
            hair.castShadow = true;
            headPivot.add(hair);
            if (style === 1) {
                var backHair = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.29, 0.10), hairMat);
                backHair.position.set(0, -0.05, -0.105);
                headPivot.add(backHair);
            } else if (style === 2) {
                var bun = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), hairMat);
                bun.position.set(0, 0.16, -0.11);
                headPivot.add(bun);
            }
        }

        /* role details -------------------------------------------------- */
        if (role === 'doctor') {
            var coat = new THREE.Mesh(
                new THREE.CylinderGeometry(0.262, 0.248, 0.74, 18, 1, true, 0.38, Math.PI * 2 - 0.76),
                new THREE.MeshLambertMaterial({ color: 0xfafdff, side: THREE.DoubleSide })
            );
            coat.position.y = 0.26;
            coat.scale.z = 0.74;
            coat.castShadow = true;
            spine.add(coat);

            var vneck = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.2, 4), solid(0x1e4a7a));
            vneck.rotation.y = Math.PI / 4;
            vneck.position.set(0, 0.44, 0.155);
            vneck.scale.z = 0.35;
            spine.add(vneck);

            var tube = new THREE.Mesh(
                new THREE.TorusGeometry(0.09, 0.011, 6, 18, Math.PI), solid(0x111827));
            tube.rotation.x = Math.PI / 2;
            tube.position.set(0, 0.53, 0.07);
            spine.add(tube);

            var chestPiece = new THREE.Mesh(
                new THREE.CylinderGeometry(0.028, 0.028, 0.018, 10), solid(0xc3cedb));
            chestPiece.rotation.x = Math.PI / 2;
            chestPiece.position.set(0.06, 0.36, 0.165);
            spine.add(chestPiece);
        } else if (role === 'nurse') {
            var badge = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.07, 0.012), solid(0xf8fafc));
            badge.position.set(-0.11, 0.41, 0.158);
            spine.add(badge);

            var board = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.30, 0.02), solid(0xf1f5f9));
            board.position.set(-0.23, 0.2, 0.08);
            board.rotation.z = 0.15;
            spine.add(board);
        } else if (role === 'receptionist') {
            var collar = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.02), solid(0xf1f5f9));
            collar.position.set(0, 0.47, 0.15);
            spine.add(collar);
        }

        /* arms ---------------------------------------------------------- */
        function buildArm(side) {
            var shoulder = new THREE.Group();
            shoulder.position.set(side * 0.255, 0.47, 0);
            spine.add(shoulder);

            var upperMat = role === 'doctor' ? solid(0xf4f9ff) : shirt;
            var upper = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.052, 0.30, 10), upperMat);
            upper.position.y = -0.15;
            upper.castShadow = true;
            shoulder.add(upper);

            var elbow = new THREE.Group();
            elbow.position.y = -0.30;
            shoulder.add(elbow);

            var lower = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.042, 0.28, 10), skin);
            lower.position.y = -0.14;
            lower.castShadow = true;
            elbow.add(lower);

            var hand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), skin);
            hand.scale.set(0.9, 1.15, 0.72);
            hand.position.y = -0.30;
            hand.castShadow = true;
            elbow.add(hand);

            if (role === 'patient' && side === -1) {
                var band = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.049, 0.049, 0.03, 8), solid(0x38bdf8));
                band.position.y = -0.25;
                elbow.add(band);
            }
            return { shoulder: shoulder, elbow: elbow, hand: hand };
        }
        var armL = buildArm(-1), armR = buildArm(1);

        // Height varies by a few centimetres from person to person.
        group.scale.setScalar(options.height || (0.93 + Math.random() * 0.13));

        // Static shadow map: people never cast shadows, so the depth pass is
        // not redrawn for every frame of animation.
        group.traverse(function (o) {
            if (o.isMesh) o.castShadow = false;
        });

        return {
            group: group, hips: hips, spine: spine, headPivot: headPivot,
            torso: torso, legL: legL, legR: legR, armL: armL, armR: armR, role: role,
            // Keep a flat list of pickable meshes for raycasting. Tiny face
            // details are excluded so a click lands on the body reliably.
            pickTargets: [pelvis, torso, shoulders, head, jaw, waist,
                          legL.hip.children[0], legR.hip.children[0],
                          armL.shoulder.children[0], armR.shoulder.children[0]].filter(Boolean)
        };
    }

    /* ---------------- poses ---------------- */

    function poseWalk(rig, phase) {
        var swing = Math.sin(phase);
        rig.hips.position.y = 0.94 + Math.abs(Math.cos(phase)) * 0.022;
        rig.hips.rotation.z = swing * 0.015;
        rig.spine.rotation.x = 0.05;
        rig.spine.rotation.z = -swing * 0.025;
        rig.spine.rotation.y = 0;
        rig.spine.scale.y = 1;

        rig.legL.hip.rotation.x = swing * 0.55;
        rig.legR.hip.rotation.x = -swing * 0.55;
        rig.legL.knee.rotation.x = Math.max(0, swing) * 1.0;
        rig.legR.knee.rotation.x = Math.max(0, -swing) * 1.0;
        rig.legL.foot.rotation.x = 0;
        rig.legR.foot.rotation.x = 0;

        rig.armL.shoulder.rotation.x = -swing * 0.45;
        rig.armR.shoulder.rotation.x = swing * 0.45;
        rig.armL.shoulder.rotation.z = 0.07;
        rig.armR.shoulder.rotation.z = -0.07;
        rig.armL.elbow.rotation.x = -0.2 - Math.max(0, -swing) * 0.2;
        rig.armR.elbow.rotation.x = -0.2 - Math.max(0, swing) * 0.2;

        rig.headPivot.rotation.x = Math.sin(phase * 2) * 0.02;
        rig.headPivot.rotation.y = Math.sin(phase * 0.5) * 0.08;
    }

    function poseSit(rig, t, behaviour) {
        rig.hips.position.y = 0.50;
        rig.hips.rotation.z = Math.sin(t * 0.55) * 0.012;
        rig.spine.rotation.x = -0.03;
        rig.spine.rotation.z = 0;
        rig.spine.rotation.y = Math.sin(t * 0.4) * 0.02;
        rig.spine.scale.y = 1 + Math.sin(t * 1.5) * 0.006;

        // Knees forward, shins vertical, feet flat on the floor.
        rig.legL.hip.rotation.x = -1.4;
        rig.legR.hip.rotation.x = -1.4;
        rig.legL.knee.rotation.x = 1.38 + Math.max(0, Math.sin(t * 2.6)) * 0.05;
        rig.legR.knee.rotation.x = 1.38;
        rig.legL.foot.rotation.x = 0.1;
        rig.legR.foot.rotation.x = 0.1;
        rig.legR.hip.rotation.z = 0;

        rig.armL.shoulder.rotation.z = 0.09;
        rig.armR.shoulder.rotation.z = -0.09;
        rig.headPivot.rotation.z = 0;

        if (behaviour === 'phone') {
            rig.headPivot.rotation.x = 0.24;
            rig.headPivot.rotation.y = 0.1;
            rig.armR.shoulder.rotation.x = -0.95;
            rig.armR.shoulder.rotation.z = -0.22;
            rig.armR.elbow.rotation.x = -1.4;
            rig.armL.shoulder.rotation.x = -0.4;
            rig.armL.elbow.rotation.x = -1.0;
        } else if (behaviour === 'read') {
            rig.headPivot.rotation.x = 0.3;
            rig.headPivot.rotation.y = 0;
            rig.armL.shoulder.rotation.x = -0.55;
            rig.armL.elbow.rotation.x = -1.1;
            rig.armR.shoulder.rotation.x = -0.55;
            rig.armR.elbow.rotation.x = -1.1;
        } else {
            rig.headPivot.rotation.y = Math.sin(t * 0.32) * 0.55;
            rig.headPivot.rotation.x = 0.03 + Math.sin(t * 0.7) * 0.05;
            rig.armL.shoulder.rotation.x = -0.28;
            rig.armL.elbow.rotation.x = -0.6;
            rig.armR.shoulder.rotation.x = -0.28;
            rig.armR.elbow.rotation.x = -0.6;
            // every so often, cross the legs
            if (Math.sin(t * 0.18) > 0.7) {
                rig.legR.hip.rotation.x = -1.28;
                rig.legR.hip.rotation.z = -0.16;
                rig.legR.knee.rotation.x = 1.7;
            }
        }
    }

    function poseStand(rig, t, behaviour) {
        rig.hips.position.y = 0.94;
        rig.hips.rotation.z = Math.sin(t * 0.6) * 0.012;
        rig.spine.rotation.x = 0.015;
        rig.spine.rotation.z = Math.sin(t * 0.45) * 0.01;
        rig.spine.rotation.y = 0;
        rig.spine.scale.y = 1 + Math.sin(t * 1.45) * 0.007;

        rig.legL.hip.rotation.x = 0.02;
        rig.legR.hip.rotation.x = -0.02;
        rig.legL.hip.rotation.z = 0;
        rig.legR.hip.rotation.z = 0;
        rig.legL.knee.rotation.x = 0.04;
        rig.legR.knee.rotation.x = 0.02;
        rig.legL.foot.rotation.x = 0;
        rig.legR.foot.rotation.x = 0;

        rig.armL.shoulder.rotation.z = 0.08;
        rig.armR.shoulder.rotation.z = -0.08;
        rig.armL.shoulder.rotation.x = Math.sin(t * 0.6) * 0.04 - 0.05;
        rig.armR.shoulder.rotation.x = -Math.sin(t * 0.6) * 0.04 - 0.05;
        rig.armL.elbow.rotation.x = -0.25;
        rig.armR.elbow.rotation.x = -0.25;

        rig.headPivot.rotation.y = Math.sin(t * 0.3) * 0.42;
        rig.headPivot.rotation.x = 0.02 + Math.sin(t * 0.7) * 0.03;

        if (behaviour === 'talk') {
            rig.armR.shoulder.rotation.x = -0.5 + Math.sin(t * 2.1) * 0.16;
            rig.armR.shoulder.rotation.z = -0.16;
            rig.armR.elbow.rotation.x = -0.85;
            rig.headPivot.rotation.y = Math.sin(t * 0.8) * 0.3;
            rig.headPivot.rotation.x = 0.04;
        } else if (behaviour === 'phone') {
            rig.armR.shoulder.rotation.x = -0.85;
            rig.armR.shoulder.rotation.z = -0.2;
            rig.armR.elbow.rotation.x = -1.25;
            rig.headPivot.rotation.x = 0.2;
            rig.headPivot.rotation.y = 0.08;
        }
    }

    /* A friendly reaction that overrides the idle pose for a short time. */
    function poseReact(rig, t, kind) {
        if (kind === 'wave') {
            rig.armR.shoulder.rotation.x = -1.25 + Math.sin(t * 9) * 0.16;
            rig.armR.shoulder.rotation.z = -0.20;
            rig.armR.elbow.rotation.x = -0.55 + Math.sin(t * 9) * 0.18;
            rig.headPivot.rotation.y = 0.16 + Math.sin(t * 3) * 0.08;
            rig.headPivot.rotation.x = -0.04;
            rig.spine.rotation.z = 0.03;
        } else if (kind === 'happy') {
            var hop = Math.abs(Math.sin(t * 7)) * 0.09;
            rig.hips.position.y = 0.94 + hop;
            rig.spine.rotation.x = -0.06;
            rig.armL.shoulder.rotation.x = -1.15;
            rig.armR.shoulder.rotation.x = -1.15;
            rig.armL.shoulder.rotation.z = 0.28;
            rig.armR.shoulder.rotation.z = -0.28;
            rig.armL.elbow.rotation.x = -0.35;
            rig.armR.elbow.rotation.x = -0.35;
            rig.headPivot.rotation.x = -0.08;
            rig.headPivot.rotation.y = Math.sin(t * 5) * 0.18;
        } else if (kind === 'shy') {
            rig.headPivot.rotation.x = 0.22;
            rig.headPivot.rotation.y = -0.15 + Math.sin(t * 2) * 0.05;
            rig.armL.shoulder.rotation.x = -0.35;
            rig.armR.shoulder.rotation.x = -0.35;
            rig.armL.elbow.rotation.x = -1.25;
            rig.armR.elbow.rotation.x = -1.25;
            rig.spine.rotation.x = 0.08;
        } else if (kind === 'highfive') {
            var reach = -1.55 + Math.sin(t * 8) * 0.12;
            rig.armR.shoulder.rotation.x = reach;
            rig.armR.shoulder.rotation.z = -0.12;
            rig.armR.elbow.rotation.x = -0.18;
            rig.armL.shoulder.rotation.x = -0.5;
            rig.headPivot.rotation.x = -0.12;
            rig.headPivot.rotation.y = 0.12 + Math.sin(t * 4) * 0.06;
            rig.hips.position.y = 0.94 + Math.abs(Math.sin(t * 8)) * 0.05;
        } else if (kind === 'clap') {
            rig.armL.shoulder.rotation.x = -0.95;
            rig.armR.shoulder.rotation.x = -0.95;
            rig.armL.shoulder.rotation.z = 0.12 + Math.sin(t * 11) * 0.10;
            rig.armR.shoulder.rotation.z = -0.12 - Math.sin(t * 11) * 0.10;
            rig.armL.elbow.rotation.x = -1.05;
            rig.armR.elbow.rotation.x = -1.05;
            rig.headPivot.rotation.x = -0.05;
            rig.headPivot.rotation.y = Math.sin(t * 4) * 0.12;
        } else if (kind === 'surprise') {
            rig.armL.shoulder.rotation.x = -1.45;
            rig.armR.shoulder.rotation.x = -1.45;
            rig.armL.shoulder.rotation.z = 0.32;
            rig.armR.shoulder.rotation.z = -0.32;
            rig.armL.elbow.rotation.x = -0.25;
            rig.armR.elbow.rotation.x = -0.25;
            rig.headPivot.rotation.x = -0.28;
            rig.headPivot.rotation.y = Math.sin(t * 6) * 0.14;
            rig.hips.position.y = 0.94 + Math.sin(t * 6) * 0.035;
        }
    }

    /* ---------------- waiting lounge ---------------- */

    function buildWaitingLounge() {
        waitingSeats = [];
        [-1, 1].forEach(function (side) {
            [2.5, 3.6, 4.65].forEach(function (col) {
                [0, 1, 2].forEach(function (row) {
                    var x = side * col;
                    var z = 26.0 + row * 1.16;
                    addChair(x, z, Math.PI, row === 1 ? 0x3b6fa0 : 0x2c5c8a);
                    waitingSeats.push({ x: x, z: z, rotY: Math.PI, occupant: null });
                });
            });
        });

        // Side tables, greenery and a water cooler.
        [[-3.55, 29.4], [3.55, 29.4]].forEach(function (p) {
            add(box(0.5, 0.5, 0.5, 0xd8e2ee, { cast: false }), p[0], 0.25, p[1]);
            addPlant(p[0], p[1] + 0.05);
        });
        add(box(0.42, 1.15, 0.42, 0xe8eef6), -4.5, 0.58, 30.4);
        add(box(0.34, 0.3, 0.3, 0x7dd3fc, { cast: false }), -4.5, 1.18, 30.4);

        // Bouncy props for the mini-game: tapping one makes it wobble.
        softProps = [];
        [[-3.55, 29.35, 0xe0b625], [3.55, 29.35, 0x38bdf8], [4.5, 30.4, 0x34d399]].forEach(function (p) {
            var mesh = box(0.34, 0.34, 0.34, p[2], { cast: false });
            mesh.position.set(p[0], 0.60, p[1]);
            mesh.userData.softProp = true;
            mesh.userData.baseY = 0.60;
            mesh.userData.phase = Math.random() * Math.PI * 2;
            mesh.userData.velY = 0;
            mesh.userData.offsetY = 0;
            mesh.userData.spin = 0;
            softProps.push(mesh);
            scene.add(mesh);
        });
    }

    function claimSeat(tokenId) {
        for (var i = 0; i < waitingSeats.length; i++) {
            if (!waitingSeats[i].occupant) {
                waitingSeats[i].occupant = tokenId;
                return waitingSeats[i];
            }
        }
        return null;
    }

    function releaseSeat(ch) {
        if (ch.seat) {
            ch.seat.occupant = null;
            ch.seat = null;
        }
    }

    function curveThrough(points) {
        points.forEach(function (p) { p.y = 0.05; });
        return new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.02);
    }

    function deptInsidePoint(deptId) {
        if (!stateData || !stateData.graph) return null;
        var nodeId = stateData.graph.department_nodes[String(deptId)];
        if (!nodeId) return null;
        var node = stateData.graph.nodes[nodeId];
        return world(node[0], node[1] - 22); // a couple of metres inside the door
    }

    function routeToDept(deptId, fromPos) {
        if (!stateData || !stateData.graph) return null;
        var graph = stateData.graph;
        var goal = graph.department_nodes[String(deptId)];
        if (!goal) return null;
        var path = aStar(graph, 'main_s', goal);
        if (!path.length) return null;
        var points = [new THREE.Vector3(fromPos.x, 0.05, fromPos.z)];
        // Patients waiting in the south lounge step into the centre aisle
        // first, so they do not walk through the reception desk.
        if (fromPos.z > 18) {
            points.push(new THREE.Vector3(0, 0.05, 24.9));
        }
        path.forEach(function (id) {
            var node = graph.nodes[id];
            points.push(world(node[0], node[1]));
        });
        var inside = deptInsidePoint(deptId);
        if (inside) points.push(inside);
        return curveThrough(points);
    }

    function spawnAmbientVisitors() {
        if (!embeddedMode || !stateData) return;
        if (characters.some(function (c) { return !c.demo && !c.fading; })) return;
        var visitors = [[-2.5, 27.1], [2.5, 27.1], [0, 28.2]];
        visitors.forEach(function (pos, i) {
            var rig = makeHuman({ role: 'visitor', seed: 900 + i });
            rig.group.position.set(pos[0], 0, pos[1]);
            rig.group.rotation.y = Math.PI;
            scene.add(rig.group);
            var tag = signSprite('DEMO ' + (i + 1), 'Visitor', 1.2);
            tag.position.set(0, 2.08, 0);
            rig.group.add(tag);
            characters.push({
                tokenId: 'demo-' + i,
                code: 'DEMO-' + (i + 1),
                departmentId: null,
                status: 'visitor',
                rig: rig, tag: tag,
                curve: null, length: 1, progress: 0, onArrive: null,
                mode: 'standing',
                idleT: Math.random() * 10,
                behaviour: pickBehaviour(true),
                behaviourTimer: 3 + Math.random() * 6,
                reaction: null, reactionTime: 0,
                seat: null, fading: false,
                phase: Math.random() * Math.PI * 2,
                isYou: false,
                demo: true
            });
        });
    }

    function pickBehaviour(standing) {
        var list = standing
            ? ['look', 'phone', 'talk', 'look']
            : ['look', 'phone', 'read', 'look'];
        return list[(Math.random() * list.length) | 0];
    }

    /* ---------------- patients ---------------- */

    function spawnPatient(patient, index) {
        var rig = makeHuman({ role: 'patient', seed: patient.token_id * 7 + index });
        var start = world(500, 686 + (index % 3) * 2);
        rig.group.position.set(start.x, 0, start.z);
        rig.group.rotation.y = Math.PI; // walk towards the entrance (north)
        scene.add(rig.group);

        var tag = signSprite(patient.code,
                             patient.status === 'called' ? 'CALLED' : 'Patient', 1.3);
        tag.position.set(0, 2.08, 0);
        rig.group.add(tag);

        var character = {
            tokenId: patient.token_id,
            code: patient.code,
            departmentId: patient.department_id,
            status: patient.status,
            rig: rig,
            tag: tag,
            curve: null,
            length: 1,
            progress: 0,
            onArrive: null,
            mode: patient.status === 'consulting' ? 'consulting' : 'standing',
            idleT: Math.random() * 10,
            behaviour: pickBehaviour(false),
            behaviourTimer: 4 + Math.random() * 7,
            reaction: null,
            reactionTime: 0,
            seat: null,
            fading: false,
            phase: Math.random() * Math.PI * 2,
            isYou: youToken && String(patient.code) === String(youToken)
        };

        if (character.isYou) {
            var halo = new THREE.Mesh(
                new THREE.RingGeometry(0.5, 0.68, 36),
                new THREE.MeshBasicMaterial({
                    color: 0xffd75e, transparent: true, opacity: 0.9,
                    side: THREE.DoubleSide, depthWrite: false
                })
            );
            halo.rotation.x = -Math.PI / 2;
            halo.position.y = 0.06;
            rig.group.add(halo);
            character.halo = halo;

            var youTag = signSprite('YOU', 'Your token', 1.5);
            youTag.position.set(0, 2.45, 0);
            rig.group.add(youTag);
        }

        characters.push(character);

        if (patient.status === 'consulting') {
            var inside = deptInsidePoint(patient.department_id);
            if (inside) {
                rig.group.position.set(inside.x, 0, inside.z);
                rig.group.rotation.y = Math.PI;
            }
        } else if (patient.status === 'called') {
            walkPatientToDept(character);
        } else {
            var seat = claimSeat(patient.token_id);
            if (seat) {
                character.seat = seat;
                var path = curveThrough([
                    start,
                    new THREE.Vector3(0, 0, 30.6),
                    new THREE.Vector3(seat.x * 0.8, 0, seat.z + 0.9),
                    new THREE.Vector3(seat.x, 0, seat.z + 0.45)
                ]);
                startCharacterWalk(character, path, function () { sitDown(character); });
            } else {
                // Lounge is full: wait standing in the aisle.
                var side = index % 2 ? 1 : -1;
                rig.group.position.set(side * 1.35, 0, 28.2);
                rig.group.rotation.y = Math.PI;
            }
        }

        toast(patient.code + ' checked in' +
              (patient.status === 'called'
                  ? ' and was called to ' + departmentName(patient.department_id)
                  : ' — please take a seat'));
        return character;
    }

    function startCharacterWalk(ch, curve, onArrive) {
        if (!curve) return;
        ch.curve = curve;
        ch.length = curve.getLength() || 1;
        ch.progress = 0;
        ch.onArrive = onArrive || null;
    }

    function sitDown(ch) {
        if (!ch.seat) {
            ch.mode = 'standing';
            return;
        }
        ch.mode = 'seated';
        ch.rig.group.position.set(ch.seat.x, 0, ch.seat.z);
        ch.rig.group.rotation.y = ch.seat.rotY;
        ch.idleT = 0;
        ch.behaviour = pickBehaviour(false);
        ch.behaviourTimer = 4 + Math.random() * 7;
    }

    function walkPatientToDept(ch) {
        releaseSeat(ch);
        var from = ch.rig.group.position.clone();
        var curve = routeToDept(ch.departmentId, from);
        if (!curve) {
            ch.mode = 'standing';
            return;
        }
        ch.mode = 'called';
        ch.behaviour = 'look';
        startCharacterWalk(ch, curve, function () { arriveAtDept(ch); });
        toast(ch.code + ' is on the way to ' + departmentName(ch.departmentId), 'called');
    }

    function arriveAtDept(ch) {
        ch.mode = 'consulting';
        ch.idleT = 0;
        ch.behaviour = Math.random() < 0.5 ? 'talk' : 'look';
        ch.behaviourTimer = 4 + Math.random() * 6;
        toast(ch.code + ' arrived at ' + departmentName(ch.departmentId), 'arrived');
    }

    function departmentName(id) {
        var d = (stateData && stateData.departments ? stateData.departments : []).filter(function (x) {
            return String(x.department_id) === String(id);
        })[0];
        return d ? d.name : 'the department';
    }

    function animateCharacter(ch, dt) {
        var rig = ch.rig;

        if (ch.curve) {
            var step = (WALK_SPEED * speed * dt) / ch.length;
            ch.progress = Math.min(1, ch.progress + step);
            var point = ch.curve.getPointAt(ch.progress);
            var tangent = ch.curve.getTangentAt(ch.progress);
            var targetYaw = Math.atan2(tangent.x, tangent.z);
            var deltaYaw = targetYaw - rig.group.rotation.y;
            while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
            while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
            rig.group.rotation.y += deltaYaw * Math.min(1, dt * 7);
            rig.group.position.set(point.x, 0, point.z);

            ch.phase += dt * 7.2 * speed;
            poseWalk(rig, ch.phase);

            if (ch.progress >= 1) {
                var done = ch.onArrive;
                ch.curve = null;
                ch.onArrive = null;
                if (done) done();
            }
            return;
        }

        ch.idleT += dt;
        ch.behaviourTimer -= dt;
        if (ch.behaviourTimer <= 0) {
            ch.behaviourTimer = 5 + Math.random() * 8;
            ch.behaviour = pickBehaviour(ch.mode !== 'seated');
        }

        if (ch.reaction) {
            ch.reactionTime += dt;
            poseReact(rig, ch.reactionTime, ch.reaction);
            if (ch.reactionTime > 1.35) {
                ch.reaction = null;
                ch.reactionTime = 0;
            }
        } else if (ch.mode === 'seated') {
            poseSit(rig, ch.idleT, ch.behaviour);
        } else {
            poseStand(rig, ch.idleT, ch.behaviour);
        }

        if (ch.halo) {
            ch.halo.rotation.z += dt * 0.7;
        }
    }

    function fadeCharacter(ch, dt) {
        ch.fading = true;
        var s = Math.max(0, ch.rig.group.scale.x - dt * 0.6);
        ch.rig.group.scale.setScalar(s);
        if (s <= 0.02) {
            scene.remove(ch.rig.group);
            return true;
        }
        return false;
    }

    /* ------------------------------------------------------------------ */
    /* camera                                                              */
    /* ------------------------------------------------------------------ */

    function isoPosition() {
        return new THREE.Vector3(28, 86, 112);
    }

    function setCamera(position, target, animate) {
        if (!animate) {
            camera.position.copy(position);
            controls.target.copy(target);
            controls.update();
            return;
        }
        cameraAnim = {
            fromPos: camera.position.clone(),
            toPos: position.clone(),
            fromTarget: controls.target.clone(),
            toTarget: target.clone(),
            t: 0
        };
    }

    function focusRoom(room) {
        if (!room) return;
        var centre = world(room.x + room.w / 2, room.y + room.h / 2);
        setCamera(
            new THREE.Vector3(centre.x + 12, 18, centre.z + 14),
            new THREE.Vector3(centre.x, 0.5, centre.z),
            true
        );
    }

    function focusDepartment(deptId) {
        focusRoom((stateData.rooms || []).filter(function (r) {
            return String(r.department_id) === String(deptId);
        })[0]);
    }

    function startWalk() {
        var deptId = selectedDept;
        if (!deptId && stateData.departments.length) deptId = stateData.departments[0].department_id;
        var curve = deptId ? routeFor(deptId, 0) : null;
        if (!curve) { toast('Select a department first.'); return; }
        walk.on = true;
        walk.curve = curve;
        walk.u = 0;
        setRoofVisible(false);
        controls.enabled = false;
        var btn = document.getElementById('btnWalk');
        btn.classList.add('is-active');
        btn.innerHTML = '<i class="fas fa-person-walking-arrow-right"></i> Exit walk';
        toast('Walking from reception to ' + departmentName(deptId) + '…');
    }

    /* Arrow pad: orbit the camera 360 degrees around the hospital. */
    var orbitTo = null;

    function currentSpherical() {
        return new THREE.Spherical().setFromVector3(
            camera.position.clone().sub(controls.target)
        );
    }

    function moveView(direction) {
        if (!camera || !controls) return;
        if (walk.on) stopWalk();
        if (cameraAnim) cameraAnim = null;

        var sphere = (orbitTo || currentSpherical()).clone();
        var turn = 0.16;   // about 9 degrees per press
        var tilt = 0.09;

        if (direction === 'left') sphere.theta += turn;
        else if (direction === 'right') sphere.theta -= turn;
        else if (direction === 'up') sphere.phi = Math.max(0.2, sphere.phi - tilt);
        else if (direction === 'down') sphere.phi = Math.min(1.45, sphere.phi + tilt);

        orbitTo = sphere;
    }

    function updateOrbit(dt) {
        if (!orbitTo) return;
        var current = currentSpherical();
        var k = Math.min(1, dt * 8);
        current.theta += (orbitTo.theta - current.theta) * k;
        current.phi += (orbitTo.phi - current.phi) * k;
        current.radius = orbitTo.radius;

        camera.position.copy(controls.target).add(
            new THREE.Vector3().setFromSpherical(current)
        );
        camera.lookAt(controls.target);

        if (Math.abs(orbitTo.theta - current.theta) < 0.002 &&
            Math.abs(orbitTo.phi - current.phi) < 0.002) {
            orbitTo = null;
        }
    }

    function bindNavPad() {
        var pad = app.querySelector('.sim-nav-pad');
        if (!pad) return;
        var timer = null;
        var stop = function () {
            if (timer) { clearInterval(timer); timer = null; }
        };
        Array.prototype.forEach.call(pad.querySelectorAll('.sim-nav-btn'), function (btn) {
            var dir = btn.getAttribute('data-move');
            btn.addEventListener('pointerdown', function (e) {
                e.preventDefault();
                moveView(dir);
                stop();
                timer = setInterval(function () { moveView(dir); }, 220);
            });
            ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (evt) {
                btn.addEventListener(evt, stop);
            });
        });
    }

    function stopWalk() {
        walk.on = false;
        walk.curve = null;
        controls.enabled = true;
        var btn = document.getElementById('btnWalk');
        if (btn) {
            btn.classList.remove('is-active');
            btn.innerHTML = '<i class="fas fa-person-walking"></i> Walkthrough';
        }
    }

    /* ------------------------------------------------------------------ */
    /* UI                                                                  */
    /* ------------------------------------------------------------------ */

    /* ---------------- mini-game UI and picking ---------------- */

    function updateScoreHud() {
        var scoreEl = document.getElementById('simScore');
        if (scoreEl) scoreEl.textContent = String(score);
        var comboEl = document.getElementById('simCombo');
        if (comboEl) {
            comboEl.textContent = combo > 1 ? 'x' + combo : '';
            comboEl.style.display = combo > 1 ? '' : 'none';
        }
    }

    function characterLabel(ch) {
        if (!ch) return '';
        return ch.code + (ch.isYou ? ' (You)' : ch.demo ? ' (Demo visitor)' : '') + ' · ' +
               (ch.status || 'waiting').replace(/^./, function (c) { return c.toUpperCase(); });
    }

    function setHoveredCharacter(ch) {
        if (hoveredCharacter === ch) return;
        hoveredCharacter = ch;
        var stage = document.getElementById('simStage');
        if (!stage || !hoverLabel) return;
        if (!ch) {
            hoverLabel.classList.remove('is-visible');
            stage.style.cursor = '';
            return;
        }
        hoverLabel.textContent = characterLabel(ch);
        hoverLabel.classList.add('is-visible');
        stage.style.cursor = 'pointer';
    }

    function selectCharacter(ch) {
        selectedCharacter = ch;
        var panel = document.getElementById('simCharCard');
        if (!panel) return;
        if (!ch) {
            panel.classList.remove('is-visible');
            return;
        }
        document.getElementById('simCharName').textContent = characterLabel(ch);
        var hint = ch.demo
            ? 'Demo visitor — tap again, or use Space to cheer.'
            : ch.isYou ? 'Tap again to wave back at yourself.'
                       : 'Tap again, or press Space to cheer.';
        if (followTarget === ch) hint = 'Following ' + ch.code + ' — press F to stop.';
        document.getElementById('simCharHint').textContent = hint;
        panel.classList.add('is-visible');
    }

    var REACTIONS = {
        wave: { points: 10, text: ' waved back!' },
        happy: { points: 15, text: ' is smiling!' },
        clap: { points: 15, text: ' clapped for you!' },
        highfive: { points: 20, text: ' gave a high-five!' },
        surprise: { points: 20, text: ' is surprised!' },
        shy: { points: 10, text: ' got shy.' }
    };

    function reactTo(ch, kind) {
        if (!ch || ch.fading) return;
        if (!REACTIONS[kind]) kind = 'wave';
        ch.reaction = kind;
        ch.reactionTime = 0;
        ch.behaviourTimer = 2.5 + Math.random() * 3;
        var now = Date.now();
        combo = (now - lastReactionAt < 2600) ? Math.min(9, combo + 1) : 1;
        lastReactionAt = now;
        var gained = combo * REACTIONS[kind].points;
        score += gained;
        updateScoreHud();
        toast(ch.code + REACTIONS[kind].text + ' +' + gained, 'arrived');
        var hud = document.getElementById('simGameHud');
        if (hud) {
            hud.classList.remove('is-bump');
            void hud.offsetWidth;
            hud.classList.add('is-bump');
        }
    }

    function cheer() {
        var ch = selectedCharacter || hoveredCharacter ||
                 characters.filter(function (c) { return !c.fading; })[0];
        if (!ch) { toast('Tap a person in the hospital first.'); return; }
        selectCharacter(ch);
        reactTo(ch, 'happy');
    }

    function setRayFromPointer(clientX, clientY) {
        if (!camera || !renderer || !host || !renderer.domElement) return false;
        var rect = renderer.domElement.getBoundingClientRect();
        if (!rect.width || !rect.height) return false;
        pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        return true;
    }

    function pickAt(clientX, clientY) {
        if (!setRayFromPointer(clientX, clientY)) return null;
        var targets = [];
        characters.forEach(function (ch) {
            if (ch.fading || !ch.rig) return;
            (ch.rig.pickTargets || []).forEach(function (mesh) {
                mesh.userData.character = ch;
                targets.push(mesh);
            });
        });
        softProps.forEach(function (mesh) { targets.push(mesh); });
        if (!targets.length) return null;

        var hits = raycaster.intersectObjects(targets, false);
        return hits.length ? hits[0].object : null;
    }

    function groundPointAt(clientX, clientY) {
        if (!setRayFromPointer(clientX, clientY)) return null;
        var point = new THREE.Vector3();
        if (!raycaster.ray.intersectPlane(floorPlane, point)) return null;
        if (point.x < -46 || point.x > 46 || point.z < -32 || point.z > 32) return null;
        return point;
    }

    function onPointerDown(e) {
        pointerDown = { x: e.clientX, y: e.clientY, t: Date.now() };
    }

    function onPointerUp(e) {
        if (!pointerDown) return;
        var moved = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
        var held = Date.now() - pointerDown.t;
        pointerDown = null;
        if (moved > 8 || held > 650) {
            // A camera drag hands control back to the player.
            clearMoveGoal();
            if (followTarget) setFollowTarget(null, true);
            return;
        }

        var hit = pickAt(e.clientX, e.clientY);
        if (!hit) {
            var point = groundPointAt(e.clientX, e.clientY);
            if (point) moveToPoint(point);
            else selectCharacter(null);
            return;
        }
        if (hit.userData.softProp) {
            hit.userData.velY = 4.2;
            hit.userData.spin = (Math.random() - 0.5) * 2.5;
            score += 5;
            updateScoreHud();
            toast('Nice tap! +5', 'arrived');
            return;
        }
        var ch = hit.userData.character;
        if (!ch) return;
        selectCharacter(ch);
        var kinds = ['wave', 'happy', 'clap', 'highfive', 'surprise', 'shy'];
        var next = kinds[(Math.random() * kinds.length) | 0];
        if (ch.reaction === next) next = kinds[(kinds.indexOf(next) + 1) % kinds.length];
        reactTo(ch, next);
        ch.lastTapAt = Date.now();
    }

    function onPointerMove(e) {
        if (pointerDown) return;
        var hit = pickAt(e.clientX, e.clientY);
        setHoveredCharacter(hit ? hit.userData.character || null : null);
    }

    function buildMiniGameUi() {
        var stage = document.getElementById('simStage');
        if (!stage || !renderer || !renderer.domElement) return;

        if (!hoverLabel) {
            hoverLabel = document.createElement('div');
            hoverLabel.className = 'sim-hover-label';
            stage.appendChild(hoverLabel);
        }
        if (!helpCard) {
            helpCard = document.createElement('div');
            helpCard.className = 'sim-game-help';
            helpCard.innerHTML = '<i class="fas fa-gamepad"></i> W/A/S/D or click floor to move &middot; F follow &middot; Space cheer &middot; tap people';
            stage.appendChild(helpCard);
            setTimeout(function () {
                if (helpCard) helpCard.classList.add('is-faded');
            }, 9000);
        }

        var hud = document.createElement('div');
        hud.id = 'simGameHud';
        hud.className = 'sim-game-hud';
        hud.innerHTML =
            '<span class="sim-hud-label">Kindness</span>' +
            '<span class="sim-hud-score" id="simScore">0</span>' +
            '<span class="sim-hud-combo" id="simCombo"></span>';
        stage.appendChild(hud);

        var card = document.createElement('div');
        card.id = 'simCharCard';
        card.className = 'sim-char-card';
        card.innerHTML =
            '<button type="button" class="sim-char-close" aria-label="Close">&times;</button>' +
            '<b id="simCharName">Patient</b>' +
            '<span id="simCharHint">Tap again to interact.</span>';
        stage.appendChild(card);
        card.querySelector('.sim-char-close').addEventListener('click', function () {
            selectCharacter(null);
        });

        var actions = document.createElement('div');
        actions.id = 'simGameActions';
        actions.className = 'sim-game-actions';
        actions.innerHTML =
            '<button type="button" data-react="wave" title="Key 1"><i class="fas fa-hand"></i> Wave</button>' +
            '<button type="button" data-react="happy" title="Space or key 2"><i class="fas fa-face-smile"></i> Cheer</button>' +
            '<button type="button" data-react="highfive" title="Key 3"><i class="fas fa-hand-high-five"></i> High-five</button>' +
            '<button type="button" data-react="shy" title="Key 4"><i class="fas fa-face-flushed"></i> Tease</button>';
        stage.appendChild(actions);
        actions.addEventListener('click', function (e) {
            var btn = e.target.closest('button[data-react]');
            if (!btn) return;
            var ch = selectedCharacter || hoveredCharacter ||
                     characters.filter(function (c) { return !c.fading; })[0];
            if (!ch) { toast('Tap a person in the hospital first.'); return; }
            selectCharacter(ch);
            reactTo(ch, btn.getAttribute('data-react'));
        });

        renderer.domElement.addEventListener('pointerdown', onPointerDown);
        renderer.domElement.addEventListener('pointerup', onPointerUp);
        renderer.domElement.addEventListener('pointermove', onPointerMove);
        renderer.domElement.addEventListener('pointerleave', function () {
            setHoveredCharacter(null);
            pointerDown = null;
        });

        if (embeddedMode) {
            // In the small queue view the left/right panels are hidden, so put
            // the common controls directly over the scene.
            var mini = document.createElement('div');
            mini.className = 'sim-mini-controls';
            mini.innerHTML =
                '<button type="button" id="miniPause" title="Pause or resume"><i class="fas fa-pause"></i></button>' +
                '<button type="button" id="miniView" title="Switch view"><i class="fas fa-cube"></i></button>' +
                '<button type="button" id="miniFollow" title="Follow selected person"><i class="fas fa-user-check"></i></button>' +
                '<button type="button" id="miniWave" title="Wave"><i class="fas fa-hand"></i></button>';
            stage.appendChild(mini);
            mini.querySelector('#miniPause').addEventListener('click', function () {
                var pauseBtn = document.getElementById('btnPause');
                if (pauseBtn) pauseBtn.click();
                this.innerHTML = '<i class="fas ' +
                    (running ? 'fa-pause' : 'fa-play') + '"></i>';
            });
            mini.querySelector('#miniView').addEventListener('click', function () {
                if (requestedView === 'lobby') {
                    setRoofVisible(false);
                    setCamera(isoPosition(), new THREE.Vector3(0, 0, 0), true);
                } else {
                    setRoofVisible(false);
                    setCamera(new THREE.Vector3(0, 15, 34),
                              new THREE.Vector3(0, 0.6, 26.2), true);
                }
            });
            mini.querySelector('#miniFollow').addEventListener('click', function () {
                var ch = selectedCharacter || hoveredCharacter ||
                         characters.filter(function (c) { return !c.fading; })[0];
                if (!ch) { toast('Tap a person to follow first.'); return; }
                setFollowTarget(followTarget === ch ? null : ch);
            });
            mini.querySelector('#miniWave').addEventListener('click', function () {
                var ch = selectedCharacter || characters.filter(function (c) {
                    return c.isYou || (!c.fading && c.mode !== 'consulting');
                })[0];
                if (ch) { selectCharacter(ch); reactTo(ch, 'wave'); }
            });
        }
    }

    function updateSoftProps(dt) {
        softProps.forEach(function (mesh) {
            var d = mesh.userData;
            d.phase += dt * 1.8;
            var y = d.offsetY || 0;
            var v = d.velY || 0;
            v += (-46 * y - 7 * v) * dt;
            y += v * dt;
            d.offsetY = y;
            d.velY = Math.abs(v) < 0.01 ? 0 : v;
            d.spin = (d.spin || 0) * Math.max(0, 1 - dt * 3);
            mesh.position.y = d.baseY + Math.sin(d.phase) * 0.025 + y;
            mesh.rotation.y += dt * (0.7 + d.spin);
            mesh.rotation.z = Math.sin(d.phase * 0.7) * 0.05 + y * 0.18;
        });
    }

    function toast(text, kind) {
        var el = document.createElement('div');
        el.className = 'sim-toast' + (kind ? ' ' + kind : '');
        el.textContent = text;
        var box = document.getElementById('simToasts');
        if (!box) return;
        box.appendChild(el);
        setTimeout(function () {
            el.style.opacity = '0';
            el.style.transition = 'opacity .4s ease';
            setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 450);
        }, 4200);
    }

    function renderDepartmentList() {
        var list = document.getElementById('deptList');
        if (!list || !stateData) return;
        list.innerHTML = '';
        var query = (document.getElementById('deptSearch').value || '').toLowerCase();

        stateData.departments.forEach(function (dept) {
            if (query && dept.name.toLowerCase().indexOf(query) === -1) return;
            var li = document.createElement('li');
            li.setAttribute('data-dept', dept.department_id);
            if (String(selectedDept) === String(dept.department_id)) li.classList.add('active');
            var icon = DEPT_ICONS[dept.name] || 'fa-hospital';
            var dot = '<span class="dept-dot" style="background:' +
                      colorToCss(DEPT_COLORS[dept.name] || DEPT_FALLBACK_COLOR) + '"></span>';
            li.innerHTML = dot + '<i class="fas ' + icon + '"></i><span>' + dept.name + '</span>' +
                           '<span class="count">' + (dept.waiting || 0) + '</span>';
            li.addEventListener('click', function () {
                selectedDept = dept.department_id;
                selectedRoomKey = null;
                renderDepartmentList();
                renderDepartmentPanel();
                focusDepartment(selectedDept);
                highlightDept();
            });
            list.appendChild(li);
        });

        // The four support facilities (Pharmacy, Lab, Billing, Imaging) share the
        // same floor but are not clinical routing departments.
        facilityRooms().forEach(function (room) {
            var name = FACILITY_NAMES[room.key] || room.name;
            if (query && name.toLowerCase().indexOf(query) === -1) return;
            var li = document.createElement('li');
            li.className = 'is-facility';
            if (selectedRoomKey === room.key) li.classList.add('active');
            li.innerHTML = '<span class="dept-dot" style="background:' +
                           colorToCss(DEPT_COLORS[name] || DEPT_FALLBACK_COLOR) + '"></span>' +
                           '<i class="fas ' + (DEPT_ICONS[name] || 'fa-hospital') + '"></i>' +
                           '<span>' + name + '</span><span class="count">•</span>';
            li.addEventListener('click', function () { selectFacility(room); });
            list.appendChild(li);
        });
    }

    function facilityRooms() {
        return (stateData && stateData.rooms ? stateData.rooms : []).filter(function (r) {
            return !r.department_id;
        });
    }

    function roomByKey(key) {
        return (stateData && stateData.rooms ? stateData.rooms : []).filter(function (r) {
            return r.key === key;
        })[0];
    }

    function selectFacility(room) {
        selectedDept = null;
        selectedRoomKey = room.key;
        renderDepartmentList();
        document.getElementById('deptName').textContent = FACILITY_NAMES[room.key] || room.name;
        document.getElementById('deptDoctor').textContent =
            'Hospital facility · ' + (room.wing || '');
        document.getElementById('deptWaiting').textContent = '0';
        document.getElementById('deptConsulting').textContent = '0';
        document.getElementById('deptNext').textContent = '—';
        document.getElementById('queueList').innerHTML = '';
        document.getElementById('queueEmpty').style.display = 'block';
        document.getElementById('queueEmpty').textContent = 'No patient queue for this facility.';
        focusRoom(room);
        highlightDept();
    }

    function renderDepartmentPanel() {
        if (!stateData) return;
        var dept = stateData.departments.filter(function (d) {
            return String(d.department_id) === String(selectedDept);
        })[0];
        if (!dept) return;
        document.getElementById('deptName').textContent = dept.name;
        document.getElementById('deptDoctor').textContent =
            (dept.doctor_name || 'Doctor not assigned') + (dept.room ? ' · Room ' + dept.room : '');
        document.getElementById('deptWaiting').textContent = dept.waiting || 0;
        document.getElementById('deptConsulting').textContent = dept.consulting || 0;
        document.getElementById('deptNext').textContent = dept.next_token || '—';

        var ul = document.getElementById('queueList');
        var empty = document.getElementById('queueEmpty');
        ul.innerHTML = '';
        var tokens = dept.tokens || [];
        empty.style.display = tokens.length ? 'none' : 'block';
        empty.textContent = 'No patients in this queue yet.';
        tokens.slice().reverse().forEach(function (t) {
            var li = document.createElement('li');
            li.innerHTML = '<span class="code">' + t.code + '</span>' +
                           '<span>' + t.patient + '</span>' +
                           '<span class="status ' + t.status + '">' + t.status + '</span>';
            ul.appendChild(li);
        });
    }

    function updateStats() {
        if (!stateData) return;
        document.getElementById('statActive').textContent = String(stateData.stats.active).padStart(2, '0');
        document.getElementById('statQueue').textContent = String(stateData.stats.in_queue).padStart(2, '0');
        var conn = document.getElementById('statConn');
        var dot = document.getElementById('statDot');
        conn.textContent = connectionOk ? 'Live' : 'Offline';
        conn.classList.toggle('is-live', connectionOk);
        dot.classList.toggle('is-live', connectionOk);
    }

    var highlightMesh = null;

    function highlightDept() {
        if (highlightMesh) {
            scene.remove(highlightMesh);
            highlightMesh.geometry.dispose();
            highlightMesh.material.dispose();
            highlightMesh = null;
        }
        if (!stateData) return;
        var room = selectedRoomKey ? roomByKey(selectedRoomKey) : (stateData.rooms || []).filter(function (r) {
            return String(r.department_id) === String(selectedDept);
        })[0];
        if (!room) return;
        var a = world(room.x, room.y);
        var b = world(room.x + room.w, room.y + room.h);
        highlightMesh = new THREE.Mesh(
            new THREE.PlaneGeometry((b.x - a.x) - 0.3, (b.z - a.z) - 0.3),
            new THREE.MeshBasicMaterial({ color: 0x2f7cf6, transparent: true, opacity: 0.25 })
        );
        highlightMesh.rotation.x = -Math.PI / 2;
        highlightMesh.position.set((a.x + b.x) / 2, 0.04, (a.z + b.z) / 2);
        scene.add(highlightMesh);
        if (selectedDept) drawRoute(selectedDept);
    }

    var routeMesh = null;

    function drawRoute(deptId) {
        if (routeMesh) {
            scene.remove(routeMesh);
            routeMesh.geometry.dispose();
            routeMesh.material.dispose();
            routeMesh = null;
        }
        var curve = routeFor(deptId, 0);
        if (!curve) return;
        routeMesh = new THREE.Mesh(
            new THREE.TubeGeometry(curve, 90, 0.22, 6, false),
            new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 })
        );
        scene.add(routeMesh);
    }

    /* ------------------------------------------------------------------ */
    /* data sync                                                           */
    /* ------------------------------------------------------------------ */

    function syncPatients() {
        if (!stateData) return;
        var known = {};
        characters.forEach(function (ch) { known[ch.tokenId] = ch; });

        var active = stateData.patients.filter(function (p) {
            return p.status === 'waiting' || p.status === 'called' || p.status === 'consulting';
        }).slice(0, MAX_PATIENTS);

        active.forEach(function (p, index) {
            var tokenId = p.token_id;
            var ch = known[tokenId];
            if (!ch) {
                spawnPatient(p, index);
                return;
            }

            var previous = ch.status;
            ch.status = p.status;

            if (p.status === 'called') {
                // Walk from the lounge to the department as soon as the token
                // is called. An in-progress seat walk is interrupted.
                if (previous !== 'called' && ch.mode !== 'called' && ch.mode !== 'consulting') {
                    walkPatientToDept(ch);
                }
            } else if (p.status === 'consulting') {
                if (ch.mode !== 'consulting' && ch.mode !== 'called') {
                    walkPatientToDept(ch);
                }
            } else if (p.status === 'waiting' && !ch.curve &&
                       ch.mode !== 'seated' && ch.mode !== 'consulting') {
                var seat = claimSeat(tokenId);
                if (seat) {
                    ch.seat = seat;
                    sitDown(ch);
                }
            }
        });

        // Completed or missing tokens fade out and free their seat.
        characters.forEach(function (ch) {
            if (ch.demo) return; // Ambient visitors are not queue tokens.
            var still = active.filter(function (p) { return p.token_id === ch.tokenId; })[0];
            if (!still && !ch.fading) {
                ch.fading = true;
                releaseSeat(ch);
            }
        });
    }

    function loadState() {
        if (document.hidden) return;
        fetch('/api/simulation/state', { credentials: 'same-origin', cache: 'no-store' })
            .then(function (r) { return r.json(); })
            .then(function (payload) {
                if (!payload || !payload.success) throw new Error('bad payload');
                connectionOk = true;
                var first = !stateData;
                stateData = payload;
                if (first) lowFrameBudgetReset();
                if (!selectedDept) selectedDept = payload.departments.length ? payload.departments[0].department_id : null;

                // The map page links its 2D selection to this 3D view.
                if (first && requestedDept) {
                    var wanted = payload.departments.filter(function (d) {
                        return String(d.department_id) === String(requestedDept);
                    })[0];
                    if (wanted) selectedDept = wanted.department_id;
                }

                if (first) {
                    buildBuilding();
                    renderer.shadowMap.needsUpdate = true;
                    startModelQueue();
                    highlightDept();
                    if (loading) loading.classList.add('is-hidden');
                    if (requestedView === 'lobby') {
                        // Seen from the inside, the exterior billboard would
                        // block the entrance hall, so hide it in this tour view.
                        ['entranceBrand', 'entranceCross', 'entranceCrossH'].forEach(function (name) {
                            var obj = scene.getObjectByName(name);
                            if (obj) obj.visible = false;
                        });
                        setCamera(new THREE.Vector3(0, 15, 34),
                                  new THREE.Vector3(0, 0.6, 26.2), false);
                    } else if (requestedDept && selectedDept && !overviewOnly) {
                        setTimeout(function () { focusDepartment(selectedDept); }, 120);
                    }
                }
                renderDepartmentList();
                renderDepartmentPanel();
                updateStats();
                syncPatients();
                if (first) spawnAmbientVisitors();
            })
            .catch(function () {
                connectionOk = false;
                updateStats();
                if (loading) loading.classList.add('is-hidden');
            });
    }

    /* ------------------------------------------------------------------ */
    /* boot                                                                */
    /* ------------------------------------------------------------------ */

    function initScene() {
        var rawDpr = window.devicePixelRatio || 1;
        // Antialiasing on a 1x screen is cheap; on HiDPI screens the extra
        // pixels already smooth the image and cost too much on weak GPUs.
        renderer = new THREE.WebGLRenderer({ antialias: rawDpr <= 1, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(rawDpr, 1.0));
        renderer.setSize(host.clientWidth || 800, host.clientHeight || 500);
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        // The building is static, so the shadow map is drawn once (and after a
        // quality change) instead of on every animation frame.
        renderer.shadowMap.autoUpdate = false;
        renderer.shadowMap.needsUpdate = true;
        if (THREE.sRGBEncoding) renderer.outputEncoding = THREE.sRGBEncoding;
        host.appendChild(renderer.domElement);

        scene = new THREE.Scene();
        scene.background = new THREE.Color(0xd6e6fb);
        scene.fog = new THREE.Fog(0xd6e6fb, 190, 340);

        camera = new THREE.PerspectiveCamera(42, 1, 0.1, 900);
        camera.position.copy(isoPosition());
        camera.lookAt(0, 0, 0);

        controls = new THREE.OrbitControls(camera, renderer.domElement);

        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.maxPolarAngle = Math.PI * 0.48;
        controls.minDistance = 8;
        controls.maxDistance = 220;
        controls.target.set(0, 0, 0);
        controls.update();

        scene.add(new THREE.HemisphereLight(0xe8f2ff, 0x2b3b52, 0.5));
        sunLight = new THREE.DirectionalLight(0xfff4e2, 0.92);
        sunLight.position.set(-55, 90, 55);
        sunLight.castShadow = true;
        sunLight.shadow.mapSize.width = 1024;
        sunLight.shadow.mapSize.height = 1024;
        sunLight.shadow.camera.left = -80;
        sunLight.shadow.camera.right = 80;
        sunLight.shadow.camera.top = 80;
        sunLight.shadow.camera.bottom = -80;
        sunLight.shadow.camera.far = 260;
        sunLight.shadow.bias = -0.0005;
        scene.add(sunLight);
        scene.add(new THREE.AmbientLight(0xffffff, 0.16));

        // Ceiling light panels along the corridors
        var panelMat = new THREE.MeshBasicMaterial({ color: 0xfdfefe });
        for (var lz = -24; lz <= 26; lz += 12) {
            var panel = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 4.2), panelMat);
            panel.rotation.x = Math.PI / 2;
            panel.position.set(0, WALL_H - 0.05, lz);
            scene.add(panel);
        }

        clock = new THREE.Clock();

        var resize = function () {
            var w = host.clientWidth || 800;
            var h = host.clientHeight || 500;
            renderer.setSize(w, h, false);
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
        };
        if (window.ResizeObserver) new ResizeObserver(resize).observe(host);
        window.addEventListener('resize', resize);
    }

    function ensureMoveMarker() {
        if (moveMarker || !scene) return;
        moveMarker = new THREE.Mesh(
            new THREE.RingGeometry(0.55, 0.78, 28),
            new THREE.MeshBasicMaterial({
                color: 0x38bdf8, transparent: true, opacity: 0.9,
                side: THREE.DoubleSide, depthWrite: false
            })
        );
        moveMarker.rotation.x = -Math.PI / 2;
        moveMarker.position.y = 0.07;
        moveMarker.visible = false;
        scene.add(moveMarker);
    }

    function clearMoveGoal() {
        moveGoal = null;
        if (moveMarker) moveMarker.visible = false;
    }

    function moveToPoint(point) {
        if (walk.on) stopWalk();
        if (cameraAnim) cameraAnim = null;
        if (orbitTo) orbitTo = null;
        if (followTarget) setFollowTarget(null, true);
        moveGoal = point.clone();
        moveGoal.y = 0;
        ensureMoveMarker();
        moveMarker.position.set(moveGoal.x, 0.07, moveGoal.z);
        moveMarker.visible = true;
        toast('Moving to that spot…');
    }

    function setFollowTarget(ch, quiet) {
        if (followTarget === ch) return;
        followTarget = ch || null;
        clearMoveGoal();
        if (ch) {
            selectedCharacter = ch;
            selectCharacter(ch);
            if (!quiet) toast('Following ' + ch.code + ' — press F to stop.');
        } else {
            if (selectedCharacter) selectCharacter(selectedCharacter);
            if (!quiet) toast('Follow mode off.');
        }
    }

    /* Click-to-move and follow mode share the camera with the W/A/S/D keys. */
    function updateAutoMovement(dt) {
        if (!camera || !controls) return;
        if (moveMarker && moveMarker.visible) {
            moveMarker.rotation.z += dt * 1.4;
            moveMarker.scale.setScalar(1 + Math.sin(Date.now() * 0.006) * 0.14);
        }
        if (gameKeys.w || gameKeys.a || gameKeys.s || gameKeys.d) {
            clearMoveGoal();
            if (followTarget) setFollowTarget(null, true);
            return;
        }

        if (followTarget) {
            if (followTarget.fading || characters.indexOf(followTarget) < 0) {
                setFollowTarget(null, true);
                return;
            }
            cameraAnim = null;
            orbitTo = null;
            var p = followTarget.rig.group.position;
            var look = new THREE.Vector3(p.x, 1.2, p.z);
            var offset = camera.position.clone().sub(controls.target);
            offset.y = Math.max(5, Math.min(16, offset.y));
            var desired = look.clone().add(offset);
            var k = Math.min(1, dt * 2.6);
            camera.position.lerp(desired, k);
            controls.target.lerp(look, k);
            return;
        }

        if (!moveGoal) return;
        cameraAnim = null;
        orbitTo = null;
        var dx = moveGoal.x - camera.position.x;
        var dz = moveGoal.z - camera.position.z;
        var dist = Math.hypot(dx, dz);
        if (dist < 0.4) {
            clearMoveGoal();
            return;
        }
        var step = Math.min(dist, 11 * speed * dt * (gameKeys.shift ? 1.8 : 1));
        var sx = (dx / dist) * step;
        var sz = (dz / dist) * step;
        camera.position.x += sx;
        camera.position.z += sz;
        controls.target.x += sx;
        controls.target.z += sz;
    }

    /* Game-style keyboard movement: W forward, S back, A/D strafe.
       The camera and its orbit target move together, so the view keeps its
       angle while you walk through the hospital. */
    function updateGameMovement(dt) {
        var f = (gameKeys.w ? 1 : 0) - (gameKeys.s ? 1 : 0);
        var r = (gameKeys.d ? 1 : 0) - (gameKeys.a ? 1 : 0);
        if ((!f && !r) || !camera || !controls || walk.on) return;

        if (cameraAnim) cameraAnim = null;

        var forward = new THREE.Vector3();
        camera.getWorldDirection(forward);
        forward.y = 0;
        if (forward.lengthSq() < 0.000001) return;
        forward.normalize();
        var right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

        var move = new THREE.Vector3();
        move.addScaledVector(forward, f).addScaledVector(right, r);
        if (move.lengthSq() > 0) move.normalize();

        var step = 9 * speed * dt * (gameKeys.shift ? 1.8 : 1);
        camera.position.addScaledVector(move, step);
        camera.position.x = Math.max(-160, Math.min(160, camera.position.x));
        camera.position.z = Math.max(-160, Math.min(160, camera.position.z));
        controls.target.addScaledVector(move, step);
        controls.target.x = Math.max(-160, Math.min(160, controls.target.x));
        controls.target.z = Math.max(-160, Math.min(160, controls.target.z));
    }

    var perfFrames = 0, perfTime = 0, autoLow = false, autoLowLevel = 1;

    function lowFrameBudgetReset() {
        perfFrames = 0;
        perfTime = 0;
    }

    // If the device cannot keep up, drop resolution and shadows automatically.
    function watchFrameRate(rawDt) {
        if (autoLow) return;
        perfFrames++;
        perfTime += rawDt;
        if (perfTime < 2.5) return;
        var fps = perfFrames / perfTime;
        perfFrames = 0;
        perfTime = 0;
        if (fps >= 28) { autoLowLevel = 1; return; }
        if (autoLowLevel >= 1) {
            renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 0.75));
            autoLowLevel = 2;
        } else {
            renderer.shadowMap.enabled = false;
            if (sunLight) sunLight.castShadow = false;
            autoLow = true;
        }
    }

    var frameNo = 0;

    function tick() {
        requestAnimationFrame(tick);
        var rawDt = clock.getDelta();
        if (document.hidden) return; // do not render a hidden tab
        var dt = Math.min(rawDt, 0.05);
        frameNo++;

        if (cameraAnim) {
            cameraAnim.t = Math.min(1, cameraAnim.t + dt * 1.6);
            var k = cameraAnim.t * cameraAnim.t * (3 - 2 * cameraAnim.t);
            camera.position.lerpVectors(cameraAnim.fromPos, cameraAnim.toPos, k);
            controls.target.lerpVectors(cameraAnim.fromTarget, cameraAnim.toTarget, k);
            if (cameraAnim.t >= 1) cameraAnim = null;
        }

        if (walk.on && walk.curve) {
            var length = walk.curve.getLength() || 1;
            walk.u = Math.min(1, walk.u + (dt * 1.35 * speed) / length);
            var here = walk.curve.getPointAt(walk.u);
            var ahead = walk.curve.getPointAt(Math.min(1, walk.u + 0.02));
            camera.position.set(here.x, 1.65, here.z);
            controls.target.set(ahead.x, 1.55, ahead.z);
            if (walk.u >= 1) stopWalk();
        }

        updateAutoMovement(dt);
        updateGameMovement(dt);

        if (running) {
            for (var i = characters.length - 1; i >= 0; i--) {
                var ch = characters[i];
                if (ch.fading) {
                    if (fadeCharacter(ch, dt)) characters.splice(i, 1);
                } else {
                    // Distant visitors animate at half speed to save CPU.
                    if (frameNo % 2 === 0 || ch.curve || ch.reaction ||
                        ch.rig.group.position.distanceToSquared(camera.position) < 9000) {
                        animateCharacter(ch, dt);
                    }
                }
            }
            updateStaff(dt);
            updateSoftProps(dt);
        }

        updateOrbit(dt);
        controls.update();
        renderer.render(scene, camera);
        watchFrameRate(rawDt);
    }

    function bindUI() {
        document.getElementById('btnPause').addEventListener('click', function () {
            running = !running;
            this.innerHTML = running ? '<i class="fas fa-pause"></i> Pause' : '<i class="fas fa-play"></i> Resume';
            this.classList.toggle('is-active', !running);
        });

        document.getElementById('btnReset').addEventListener('click', function () {
            stopWalk();
            setRoofVisible(false);
            setCamera(isoPosition(), new THREE.Vector3(0, 0, 0), true);
        });

        document.getElementById('btnTop').addEventListener('click', function () {
            setRoofVisible(false);
            setCamera(new THREE.Vector3(0, 110, 0.8), new THREE.Vector3(0, 0, 0), true);
        });

        document.getElementById('btnIso').addEventListener('click', function () {
            setRoofVisible(false);
            setCamera(isoPosition(), new THREE.Vector3(0, 0, 0), true);
        });

        document.getElementById('btnFront').addEventListener('click', function () {
            stopWalk();
            setRoofVisible(true);
            setCamera(new THREE.Vector3(0, 26, 104), new THREE.Vector3(0, 3, -6), true);
        });

        document.getElementById('btnWalk').addEventListener('click', function () {
            if (walk.on) { stopWalk(); } else { startWalk(); }
        });

        document.getElementById('qualSelect').addEventListener('change', function () {
            applyQuality(this.value);
        });

        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && walk.on) stopWalk();
            var tag = (e.target && e.target.tagName) || '';
            if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;

            var key = String(e.key || '').toLowerCase();
            if (key === 'shift') {
                gameKeys.shift = true;
                return;
            }

            var reactionKeys = { '1': 'wave', '2': 'happy', '3': 'highfive', '4': 'shy' };
            if (reactionKeys[key]) {
                e.preventDefault();
                var target = selectedCharacter || hoveredCharacter ||
                             characters.filter(function (c) { return !c.fading; })[0];
                if (target) { selectCharacter(target); reactTo(target, reactionKeys[key]); }
                return;
            }
            if (key === 'f') {
                e.preventDefault();
                var person = selectedCharacter || hoveredCharacter ||
                             characters.filter(function (c) { return !c.fading; })[0];
                if (!person) { toast('Tap a person to follow first.'); return; }
                setFollowTarget(followTarget === person ? null : person);
                return;
            }
            if (key === ' ' || e.code === 'Space') {
                if (tag === 'BUTTON') return; // let the focused button activate
                e.preventDefault();
                cheer();
                return;
            }
            if (gameKeys.hasOwnProperty(key)) {
                e.preventDefault();
                if (walk.on) stopWalk();
                gameKeys[key] = true;
                return;
            }

            var keys = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
            if (keys[e.key]) {
                e.preventDefault();
                moveView(keys[e.key]);
            }
        });

        document.addEventListener('keyup', function (e) {
            var key = String(e.key || '').toLowerCase();
            if (key === 'shift') gameKeys.shift = false;
            if (gameKeys.hasOwnProperty(key)) gameKeys[key] = false;
        });

        window.addEventListener('blur', function () {
            Object.keys(gameKeys).forEach(function (k) { gameKeys[k] = false; });
        });

        document.getElementById('btnFocus').addEventListener('click', function () {
            focusDepartment(selectedDept);
        });

        document.getElementById('simSpeed').addEventListener('input', function () {
            speed = parseFloat(this.value);
            document.getElementById('simSpeedLabel').textContent = speed.toFixed(2).replace(/0$/, '') + 'x';
        });

        document.getElementById('deptSearch').addEventListener('input', renderDepartmentList);

        document.getElementById('btnFullscreen').addEventListener('click', function () {
            if (!document.fullscreenElement) {
                (app.requestFullscreen || app.webkitRequestFullscreen || function () {}).call(app);
            } else {
                (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
            }
        });
    }

    function applyQuality(level) {
        var dpr = window.devicePixelRatio || 1;
        autoLow = false;
        autoLowLevel = 1;
        lowFrameBudgetReset();
        renderer.setPixelRatio(level === 'high' ? Math.min(dpr, 1.5)
                            : level === 'low' ? 0.7 : Math.min(dpr, 1.0));
        renderer.shadowMap.enabled = level !== 'low';
        renderer.shadowMap.type = THREE.PCFShadowMap;
        renderer.shadowMap.needsUpdate = true;
        if (sunLight) {
            sunLight.castShadow = level !== 'low';
            var size = level === 'high' ? 2048 : 1024;
            sunLight.shadow.mapSize.width = size;
            sunLight.shadow.mapSize.height = size;
            sunLight.shadow.camera.updateProjectionMatrix();
            if (sunLight.shadow.map) {
                sunLight.shadow.map.dispose();
                sunLight.shadow.map = null;
            }
        }
        scene.traverse(function (obj) {
            if (obj.material) {
                var mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                mats.forEach(function (m) { m.needsUpdate = true; });
            }
        });
        toast('Graphics quality: ' + level);
    }

    initScene();
    bindUI();
    bindNavPad();
    buildMiniGameUi();
    tick();
    loadState();
    pollTimer = setInterval(loadState, 4000);
})();
