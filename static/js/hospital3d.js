/* 3D hospital walk-through: game-style building with a walking patient avatar. */
(function () {
    'use strict';

    var root = document.getElementById('hospitalMap');
    if (!root) return;

    var sceneEl = root.querySelector('.mm-scene');
    var toolsEl = root.querySelector('.mm-scene-tools');
    var viewBtns = root.querySelectorAll('.mm-view-btn');
    if (!sceneEl || !viewBtns.length) return;

    var btn3d = root.querySelector('.mm-view-btn[data-view="3d"]');

    if (!(window.THREE && window.THREE.WebGLRenderer)) {
        if (btn3d) {
            btn3d.disabled = true;
            btn3d.title = '3D view could not load. Check the internet connection.';
        }
        return;
    }

    var THREE = window.THREE;
    var S = 0.1;            // metres per map unit
    var WALL_H = 3.0;
    var WALL_T = 0.18;
    var WALK_SPEED = 1.25;  // metres per second

    var deptId = root.getAttribute('data-dept');
    var renderer = null;
    var scene = null;
    var camera = null;
    var controls = null;
    var curve = null;
    var person = null;
    var limbs = null;
    var clock = null;
    var observer = null;

    var active = false;
    var playing = false;
    var following = false;
    var progress = 0;
    var duration = 8;
    var walkPhase = 0;
    var raf = 0;
    var data = null;
    var request = 0;
    var userMoved = false;

    function world(x, y) {
        return new THREE.Vector3((x - 500) * S, 0, (y - 350) * S);
    }

    function box(w, h, d, color, x, y, z) {
        var mesh = new THREE.Mesh(
            new THREE.BoxGeometry(w, h, d),
            new THREE.MeshLambertMaterial({ color: color })
        );
        mesh.position.set(x, y, z);
        return mesh;
    }

    function init() {
        renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        renderer.domElement.className = 'mm-canvas';
        sceneEl.appendChild(renderer.domElement);
        clock = new THREE.Clock();
        if (window.ResizeObserver) {
            observer = new ResizeObserver(function () { resize(); });
            observer.observe(sceneEl);
        }
    }

    function resize() {
        if (!renderer) return;
        var w = sceneEl.clientWidth || 640;
        var h = sceneEl.clientHeight || 420;
        renderer.setSize(w, h, false);
        if (camera) {
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            if (!userMoved) fitCamera();
        }
    }

    function disposeScene(target) {
        target.traverse(function (obj) {
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) {
                var mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                mats.forEach(function (m) {
                    if (m.map) m.map.dispose();
                    m.dispose();
                });
            }
        });
    }

    /* ---------- text labels ---------- */

    function labelSprite(text, sub) {
        var canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 180;
        var ctx = canvas.getContext('2d');

        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.strokeStyle = '#d7e0ec';
        ctx.lineWidth = 4;
        var r = 26;
        ctx.beginPath();
        ctx.moveTo(8 + r, 8);
        ctx.arcTo(632, 8, 632, 172, r);
        ctx.arcTo(632, 172, 8, 172, r);
        ctx.arcTo(8, 172, 8, 8, r);
        ctx.arcTo(8, 8, 632, 8, r);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#0f172a';
        var size = 46;
        ctx.font = '700 ' + size + 'px "Segoe UI", system-ui, sans-serif';
        while (ctx.measureText(text).width > 570 && size > 24) {
            size -= 2;
            ctx.font = '700 ' + size + 'px "Segoe UI", system-ui, sans-serif';
        }
        ctx.fillText(text, 34, 84);

        ctx.fillStyle = '#64748b';
        ctx.font = '600 32px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(sub, 34, 136);

        var texture = new THREE.CanvasTexture(canvas);
        texture.anisotropy = 4;
        var material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
        var sprite = new THREE.Sprite(material);
        var height = 4.6;
        sprite.scale.set(height * (640 / 180), height, 1);
        return sprite;
    }

    /* ---------- building pieces ---------- */

    function addWall(mat, x1, z1, x2, z2, height, thickness) {
        var length = Math.hypot(x2 - x1, z2 - z1);
        if (length < 0.01) return;
        var mesh = new THREE.Mesh(new THREE.BoxGeometry(length, height, thickness || WALL_T), mat);
        mesh.position.set((x1 + x2) / 2, height / 2, (z1 + z2) / 2);
        mesh.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
        scene.add(mesh);
    }

    function addCorridor(mat, x, y, w, h) {
        var plane = new THREE.Mesh(new THREE.PlaneGeometry(w * S, h * S), mat);
        var corner = world(x, y);
        plane.rotation.x = -Math.PI / 2;
        plane.position.set(corner.x + (w * S) / 2, 0.012, corner.z + (h * S) / 2);
        scene.add(plane);
    }

    // Same department colours as the 3D simulation, so rooms match in both views.
    var DEPT_TINTS = {
        'General Medicine': 0xdbe6fd,
        'Cardiology': 0xfbd9d7,
        'Dermatology': 0xfbe6cd,
        'Ophthalmology': 0xd2efeb,
        'Orthopaedics': 0xe4dbf1,
        'Paediatrics': 0xfadbe9,
        'Neurology': 0xdadeef,
        'ENT': 0xd5eef9,
        'Pharmacy': 0xfbf4e2,
        'Pathology Lab': 0xe8f5f0,
        'Billing': 0xf1edfa,
        'Imaging': 0xe6edf3
    };

    function roomTint(room) {
        var key = room.name;
        if (!room.department_id && room.key === 'pharmacy') key = 'Pharmacy';
        return DEPT_TINTS[key] || (room.department_id ? 0xeaf1fb : 0xeef4f9);
    }

    function addFurniture(room, a, b) {
        var cx = a.x + (b.x - a.x) / 2;
        var cz = a.z + (b.z - a.z) / 2;
        var deskMat = 0xd9c6a5;
        var chairMat = 0x6b7c93;
        var bedMat = 0xe8eef7;

        if (room.department_id) {
            // Consultation room: desk, doctor chair, patient chair, side cabinet
            scene.add(box(1.7, 0.75, 0.85, deskMat, cx, 0.38, cz - 0.6));
            scene.add(box(0.55, 0.95, 0.55, chairMat, cx - 0.2, 0.48, cz - 1.5));
            scene.add(box(0.5, 0.5, 0.5, chairMat, cx + 0.1, 0.25, cz + 0.45));
            scene.add(box(0.7, 1.05, 0.45, 0xe4ebf4, b.x - 0.7, 0.53, a.z + 0.6));
        } else if (room.key === 'pharmacy' || room.key === 'billing') {
            scene.add(box(2.4, 1.0, 0.7, deskMat, cx, 0.5, cz + 0.9));
            scene.add(box(0.6, 1.7, 0.5, 0xdbe4ee, b.x - 0.8, 0.85, a.z + 0.6));
            scene.add(box(0.6, 1.7, 0.5, 0xdbe4ee, b.x - 1.6, 0.85, a.z + 0.6));
        } else if (room.key === 'lab') {
            scene.add(box(2.0, 0.9, 0.7, 0xd8e6e1, cx, 0.45, cz));
            scene.add(box(0.5, 1.4, 0.5, 0xbfd4d0, b.x - 0.7, 0.7, a.z + 0.6));
        } else {
            // Imaging: scanning bed
            scene.add(box(1.2, 0.55, 2.6, bedMat, cx, 0.28, cz));
            scene.add(box(1.6, 1.9, 0.5, 0xc7d4e2, cx, 0.95, cz - 1.6));
        }
    }

    /* ---------- avatar ---------- */

    function makePerson() {
        var group = new THREE.Group();
        var skin = new THREE.MeshLambertMaterial({ color: 0xf0c49a });
        var shirt = new THREE.MeshLambertMaterial({ color: 0x1a73e8 });
        var pants = new THREE.MeshLambertMaterial({ color: 0x334155 });
        var hair = new THREE.MeshLambertMaterial({ color: 0x2b2118 });

        var torso = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.95, 14), shirt);
        torso.position.y = 1.2;

        var hips = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.28, 0.3), pants);
        hips.position.y = 0.82;

        var head = new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 14), skin);
        head.position.y = 1.86;

        var cap = new THREE.Mesh(new THREE.SphereGeometry(0.26, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), hair);
        cap.position.y = 1.9;

        var legGeo = new THREE.BoxGeometry(0.19, 0.82, 0.22);
        legGeo.translate(0, -0.41, 0);
        var legL = new THREE.Mesh(legGeo, pants);
        legL.position.set(-0.14, 0.82, 0);
        var legR = new THREE.Mesh(legGeo, pants);
        legR.position.set(0.14, 0.82, 0);

        var armGeo = new THREE.BoxGeometry(0.14, 0.72, 0.16);
        armGeo.translate(0, -0.36, 0);
        var armL = new THREE.Mesh(armGeo, shirt);
        armL.position.set(-0.38, 1.58, 0);
        var armR = new THREE.Mesh(armGeo, shirt);
        armR.position.set(0.38, 1.58, 0);

        group.add(torso, hips, head, cap, legL, legR, armL, armR);
        limbs = { legL: legL, legR: legR, armL: armL, armR: armR, body: group };
        return group;
    }

    function animatePerson(dt) {
        if (!limbs) return;
        walkPhase += dt * 7.5;
        var swing = Math.sin(walkPhase) * 0.55;
        limbs.legL.rotation.x = swing;
        limbs.legR.rotation.x = -swing;
        limbs.armL.rotation.x = -swing * 0.8;
        limbs.armR.rotation.x = swing * 0.8;
        limbs.body.position.y = Math.abs(Math.sin(walkPhase)) * 0.05;
    }

    /* ---------- scene ---------- */

    function build() {
        if (scene) {
            disposeScene(scene);
            scene = null;
        }
        scene = new THREE.Scene();
        scene.background = new THREE.Color(0xdde7f3);
        scene.fog = new THREE.Fog(0xdde7f3, 160, 320);

        camera = new THREE.PerspectiveCamera(45, 1, 0.1, 900);

        controls = new THREE.OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.maxPolarAngle = Math.PI * 0.47;
        controls.minDistance = 6;
        controls.maxDistance = 240;
        controls.addEventListener('start', function () { userMoved = true; });
        userMoved = false;

        scene.add(new THREE.HemisphereLight(0xffffff, 0x9fb0c8, 0.66));
        var sun = new THREE.DirectionalLight(0xffffff, 0.52);
        sun.position.set(-45, 80, 55);
        scene.add(sun);
        var fill = new THREE.DirectionalLight(0xcfe0ff, 0.2);
        fill.position.set(50, 35, -45);
        scene.add(fill);

        // Ground outside the building
        var ground = new THREE.Mesh(
            new THREE.PlaneGeometry(420, 420),
            new THREE.MeshLambertMaterial({ color: 0xcdd9c8 })
        );
        ground.rotation.x = -Math.PI / 2;
        ground.position.y = -0.05;
        scene.add(ground);

        // Building floor
        var floor = new THREE.Mesh(
            new THREE.PlaneGeometry(97, 67),
            new THREE.MeshLambertMaterial({ color: 0xdde6f2 })
        );
        floor.rotation.x = -Math.PI / 2;
        scene.add(floor);

        var grid = new THREE.GridHelper(96, 24, 0xbccbdd, 0xcfdae7);
        grid.position.y = 0.006;
        scene.add(grid);

        // Corridor floor
        var corridorMat = new THREE.MeshLambertMaterial({ color: 0xc6d3e4 });
        addCorridor(corridorMat, 468, 40, 64, 620);
        addCorridor(corridorMat, 40, 258, 428, 62);
        addCorridor(corridorMat, 532, 258, 428, 62);
        addCorridor(corridorMat, 40, 428, 428, 62);
        addCorridor(corridorMat, 532, 428, 428, 62);

        var wallMat = new THREE.MeshLambertMaterial({ color: 0xf3f6fb });
        var outerMat = new THREE.MeshLambertMaterial({ color: 0xa8b8cd });
        var glassMat = new THREE.MeshLambertMaterial({ color: 0x7fa6c9, transparent: true, opacity: 0.65 });

        // Outer shell with an entrance opening at the bottom centre
        var outer = { x1: world(18, 0).x, x2: world(982, 0).x, z1: world(0, 18).z, z2: world(0, 682).z };
        var doorX = world(500, 0).x;
        addWall(outerMat, outer.x1, outer.z1, outer.x2, outer.z1, 4.2, 0.4);
        addWall(outerMat, outer.x1, outer.z2, doorX - 1.7, outer.z2, 4.2, 0.4);
        addWall(outerMat, doorX + 1.7, outer.z2, outer.x2, outer.z2, 4.2, 0.4);
        addWall(outerMat, outer.x1, outer.z1, outer.x1, outer.z2, 4.2, 0.4);
        addWall(outerMat, outer.x2, outer.z1, outer.x2, outer.z2, 4.2, 0.4);

        // Windows along the outer walls
        for (var wx = -36; wx <= 36; wx += 12) {
            var win1 = box(2.6, 1.5, 0.12, 0x7fa6c9, wx, 2.1, outer.z1 + 0.2);
            scene.add(win1);
            var win2 = box(2.6, 1.5, 0.12, 0x7fa6c9, wx, 2.1, outer.z2 - 0.2);
            scene.add(win2);
        }
        for (var wz = -18; wz <= 18; wz += 12) {
            scene.add(box(0.12, 1.5, 2.6, 0x7fa6c9, outer.x1 + 0.2, 2.1, wz));
            scene.add(box(0.12, 1.5, 2.6, 0x7fa6c9, outer.x2 - 0.2, 2.1, wz));
        }

        // Rooms
        (data.rooms || []).forEach(function (room) {
            var a = world(room.x, room.y);
            var b = world(room.x + room.w, room.y + room.h);
            var gapX = world(room.door_x, 0).x;
            var half = 1.35;

            var tint = new THREE.Mesh(
                new THREE.PlaneGeometry(Math.max(0.6, (b.x - a.x) - 0.25), Math.max(0.6, (b.z - a.z) - 0.25)),
                new THREE.MeshLambertMaterial({ color: roomTint(room) })
            );
            tint.rotation.x = -Math.PI / 2;
            tint.position.set((a.x + b.x) / 2, 0.02, (a.z + b.z) / 2);
            scene.add(tint);

            var topOpen = room.door === 'top';
            var bottomOpen = room.door === 'bottom';

            if (topOpen) {
                addWall(wallMat, a.x, a.z, gapX - half, a.z, WALL_H);
                addWall(wallMat, gapX + half, a.z, b.x, a.z, WALL_H);
            } else {
                addWall(wallMat, a.x, a.z, b.x, a.z, WALL_H);
            }

            if (bottomOpen) {
                addWall(wallMat, a.x, b.z, gapX - half, b.z, WALL_H);
                addWall(wallMat, gapX + half, b.z, b.x, b.z, WALL_H);
            } else {
                addWall(wallMat, a.x, b.z, b.x, b.z, WALL_H);
            }

            addWall(wallMat, a.x, a.z, a.x, b.z, WALL_H);
            addWall(wallMat, b.x, a.z, b.x, b.z, WALL_H);

            // Door frame + lintel so the opening reads as a doorway
            var doorZ = bottomOpen ? b.z : a.z;
            addWall(wallMat, gapX - half, doorZ, gapX + half, doorZ, 0.7, WALL_T * 1.6);
            var lintel = new THREE.Mesh(
                new THREE.BoxGeometry(0.14, 2.4, 0.14),
                new THREE.MeshLambertMaterial({ color: 0x94a7bf })
            );
            lintel.position.set(gapX - half, 1.2, doorZ);
            scene.add(lintel);
            var lintel2 = lintel.clone();
            lintel2.position.x = gapX + half;
            scene.add(lintel2);
            var topPiece = box(half * 2 + 0.28, WALL_H - 2.4, 0.14, 0x94a7bf, gapX, (WALL_H + 2.4) / 2, doorZ);
            scene.add(topPiece);

            addFurniture(room, a, b);

            var sub = (room.room ? 'Room ' + room.room + ' · ' : '') + room.wing;
            var sprite = labelSprite(room.name, sub);
            sprite.position.set((a.x + b.x) / 2, WALL_H + 2.2, (a.z + b.z) / 2);
            scene.add(sprite);

            if (room.department_id && Number(room.department_id) === Number(data.destination.department_id)) {
                var glow = new THREE.Mesh(
                    new THREE.PlaneGeometry((b.x - a.x) - 0.3, (b.z - a.z) - 0.3),
                    new THREE.MeshBasicMaterial({ color: 0x1a73e8, transparent: true, opacity: 0.18 })
                );
                glow.rotation.x = -Math.PI / 2;
                glow.position.set((a.x + b.x) / 2, 0.03, (a.z + b.z) / 2);
                scene.add(glow);

                var beam = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.4, 1.5, 6.4, 22, 1, true),
                    new THREE.MeshBasicMaterial({ color: 0x1a73e8, transparent: true, opacity: 0.2, side: THREE.DoubleSide })
                );
                beam.position.set((a.x + b.x) / 2, 3.2, (a.z + b.z) / 2);
                scene.add(beam);
            }
        });

        // Waiting benches along the main corridor
        for (var i = 0; i < 3; i++) {
            scene.add(box(0.6, 0.45, 2.4, 0x7c8ea6, world(505, 330).x + 1.3 + i * 1.0, 0.23, world(505, 330).z + 2.2));
        }

        // Route
        var route = (data.route && data.route[0] && data.route[0].points) || [];
        if (route.length > 1) {
            var points = route.map(function (p) { return world(p[0], p[1]).setY(0.16); });
            curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.02);

            var glowTube = new THREE.Mesh(
                new THREE.TubeGeometry(curve, 140, 0.52, 8, false),
                new THREE.MeshBasicMaterial({ color: 0x9ec5ff, transparent: true, opacity: 0.35 })
            );
            scene.add(glowTube);

            var tube = new THREE.Mesh(
                new THREE.TubeGeometry(curve, 160, 0.26, 8, false),
                new THREE.MeshLambertMaterial({ color: 0x1a73e8 })
            );
            scene.add(tube);

            var length = curve.getLength();
            duration = Math.max(3, length / WALK_SPEED);

            person = makePerson();
            person.position.copy(curve.getPointAt(0));
            scene.add(person);
        }

        // Destination pin above the door
        var destRoom = (data.rooms || []).filter(function (r) {
            return Number(r.department_id) === Number(data.destination.department_id);
        })[0];
        if (destRoom) {
            var pinBase = world(destRoom.door_x, destRoom.door === 'bottom' ? destRoom.y + destRoom.h : destRoom.y);
            var pin = new THREE.Group();
            var cone = new THREE.Mesh(
                new THREE.ConeGeometry(0.85, 1.8, 22),
                new THREE.MeshLambertMaterial({ color: 0xe11d48 })
            );
            cone.rotation.x = Math.PI;
            cone.position.y = 0.2;
            var ball = new THREE.Mesh(
                new THREE.SphereGeometry(0.95, 22, 18),
                new THREE.MeshLambertMaterial({ color: 0xe11d48 })
            );
            ball.position.y = 1.7;
            pin.add(cone, ball);
            pin.position.set(pinBase.x, 4.4, pinBase.z);
            scene.add(pin);
        }

        progress = 0;
        playing = false;
        following = false;
        walkPhase = 0;
        resize();
        fitCamera();
    }

    function fitCamera() {
        if (!camera || !controls) return;
        var radius = 62;
        var fov = (camera.fov * Math.PI) / 180;
        var aspect = camera.aspect || 1;
        var distance = Math.max(radius / Math.tan(fov / 2), radius / (Math.tan(fov / 2) * aspect));
        distance *= 0.82;
        camera.position.set(0, distance * 0.72, distance * 0.78);
        controls.target.set(0, 0, 0);
        controls.update();
    }

    /* ---------- loop ---------- */

    function startLoop() {
        active = true;
        if (clock) clock.start();
        var tick = function () {
            if (!active) return;
            raf = requestAnimationFrame(tick);
            var dt = Math.min(clock.getDelta(), 0.05);

            if (playing && curve && person) {
                progress = Math.min(1, progress + dt / duration);
                var point = curve.getPointAt(progress);
                var tangent = curve.getTangentAt(progress);
                person.position.set(point.x, 0, point.z);
                person.rotation.y = Math.atan2(tangent.x, tangent.z);
                animatePerson(dt);

                if (following) {
                    var behind = tangent.clone().multiplyScalar(-6.5);
                    var desired = new THREE.Vector3(point.x + behind.x, 4.6, point.z + behind.z);
                    camera.position.lerp(desired, Math.min(1, dt * 3.5));
                    controls.target.lerp(new THREE.Vector3(point.x, 1.0, point.z), Math.min(1, dt * 5));
                }

                if (progress >= 1) {
                    playing = false;
                    following = false;
                    controls.enabled = true;
                }
            }

            if (controls && controls.enabled) controls.update();
            if (renderer && scene && camera) renderer.render(scene, camera);
        };
        cancelAnimationFrame(raf);
        tick();
    }

    function load() {
        var ticket = ++request;
        return fetch('/api/map/' + encodeURIComponent(deptId), { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (payload) {
                if (ticket !== request || !payload || !payload.success) return;
                data = payload;
                build();
            })
            .catch(function () { /* the 2D map stays usable */ });
    }

    function setView(view) {
        Array.prototype.forEach.call(viewBtns, function (b) {
            var on = b.getAttribute('data-view') === view;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });

        if (view === '3d') {
            if (!renderer) init();
            root.classList.add('is-3d');
            sceneEl.hidden = false;
            if (toolsEl) toolsEl.hidden = false;
            resize();
            load().then(function () {
                resize();
                startLoop();
            });
        } else {
            root.classList.remove('is-3d');
            sceneEl.hidden = true;
            if (toolsEl) toolsEl.hidden = true;
            active = false;
            playing = false;
            following = false;
            if (controls) controls.enabled = true;
            cancelAnimationFrame(raf);
            window.dispatchEvent(new Event('resize'));
        }
    }

    Array.prototype.forEach.call(viewBtns, function (btn) {
        btn.addEventListener('click', function () {
            setView(btn.getAttribute('data-view'));
        });
    });

    if (toolsEl) {
        toolsEl.addEventListener('click', function (event) {
            var btn = event.target.closest('.mm-scene-btn');
            if (!btn) return;
            var action = btn.getAttribute('data-action');
            if (action === 'play') {
                if (!curve || !person) return;
                playing = true;
                following = true;
                progress = 0;
                controls.enabled = false;
                followButtonState(true);
                placeFollowCamera();
            } else if (action === 'top') {
                camera.position.set(0, 100, 0.6);
                controls.target.set(0, 0, 0);
                controls.update();
            } else if (action === 'reset') {
                userMoved = false;
                playing = false;
                following = false;
                controls.enabled = true;
                followButtonState(false);
                fitCamera();
            }
        });
    }

    function placeFollowCamera() {
        if (!curve || !camera || !controls) return;
        var point = curve.getPointAt(0);
        var tangent = curve.getTangentAt(0);
        var behind = tangent.clone().multiplyScalar(-6.5);
        camera.position.set(point.x + behind.x, 4.6, point.z + behind.z);
        controls.target.set(point.x, 1.0, point.z);
        controls.update();
    }

    function followButtonState(on) {
        var btn = root.querySelector('.mm-scene-btn[data-action="play"]');
        if (!btn) return;
        btn.classList.toggle('is-playing', on);
        btn.innerHTML = on
            ? '<i class="fas fa-pause"></i> Walking…'
            : '<i class="fas fa-person-walking"></i> Walk route';
    }

    document.addEventListener('mm:dept', function (event) {
        var next = event.detail && event.detail.deptId;
        if (!next || String(next) === String(deptId)) return;
        deptId = String(next);
        if (root.classList.contains('is-3d')) load();
    });
})();
