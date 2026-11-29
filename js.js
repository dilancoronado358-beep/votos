// ================================================
// INICIALIZACIÓN SEGURA - Todo dentro del DOMContentLoaded
// ================================================
document.addEventListener('DOMContentLoaded', function () {

    // --- Inicializar Supabase de forma segura ---
    let supabase;
    try {
        var supabaseUrl = 'https://bfburrriwaetdxperzsv.supabase.co';
        var supabaseKey = 'sb_publishable_EQsnuLxEKRqskyQJl5WfBg_HrWn0X2F';
        supabase = window.supabase.createClient(supabaseUrl, supabaseKey);
        console.log('Supabase inicializado correctamente');
    } catch (e) {
        alert('Error crítico: No se pudo cargar la librería de base de datos.\n\n' + e.message);
        return;
    }

    // ================================================
    // ESTADO DE LA APLICACIÓN
    // ================================================
    var currentView = 'auth';
    var currentUser = null;

    // ================================================
    // NAVEGACIÓN
    // ================================================
    function navigate(viewId) {
        currentView = viewId;
        document.querySelectorAll('.view').forEach(function (el) { el.classList.remove('active'); });
        var tvBtn = document.getElementById('btn-open-tv-admin');
        if (tvBtn) tvBtn.style.display = 'none';

        if (viewId === 'auth') {
            document.body.classList.add('is-login-screen');
            document.getElementById('view-auth').classList.add('active');
        } else {
            document.body.classList.remove('is-login-screen');
            var viewMap = { 'admin': 'view-admin', 'mesa': 'view-mesa', 'base': 'view-base' };
            var targetId = viewMap[viewId] || 'view-auth';
            document.getElementById(targetId).classList.add('active');

            // Set header username
            if (currentUser && currentUser.username) {
                document.querySelectorAll('.header-username').forEach(function (el) {
                    el.textContent = currentUser.username;
                });
                var fab = document.getElementById('chat-fab');
                if (fab) fab.style.display = 'flex';
                fetchChatMessages();
            } else {
                var fab = document.getElementById('chat-fab');
                if (fab) fab.style.display = 'none';
            }

            if (viewId === 'admin') if (tvBtn) tvBtn.style.display = 'inline-block';
            if (viewId === 'base') {
                _lastVotosSig = null; _lastAsistSig = null; _lastAlertasSig = null;
                renderDashboard();
            }
            if (viewId === 'admin') {
                _lastVotosSig = null; _lastAsistSig = null; _lastUsersSig = null; _lastAlertasSig = null;
                renderAdminDashboard();
            }
        }
    }

    // ================================================
    // NOTIFICACIONES PUSH (ESCRITORIO)
    // ================================================
    function requestNotificationPermission() {
        if ('Notification' in window && Notification.permission !== 'granted' && Notification.permission !== 'denied') {
            Notification.requestPermission();
        }
    }

    function sendPushNotification(title, options) {
        if ('Notification' in window && Notification.permission === 'granted') {
            // Verificar si el documento está visible, para no spamear si ya está viéndolo
            if (document.hidden) {
                var n = new Notification(title, options);
                n.onclick = function () {
                    window.focus();
                    this.close();
                };
            }
        }
    }

    // ================================================
    // SINCRONIZACIÓN EN TIEMPO REAL (REALTIME + BROADCAST + POLLING INTELIGENTE)
    // ================================================
    var _syncChannel = null;
    var _rtChannels = [];
    var _liveSyncTimer = null;
    var _livePollInterval = null;
    var _rtReconnectTimer = null;
    var _isSyncing = false;
    var _pendingSync = false;

    var _lastVotosSig = null;
    var _lastAsistSig = null;
    var _lastUsersSig = null;
    var _lastAlertasSig = null;
    var _lastTVVotosSig = null;
    var _lastTVAlertasSig = null;
    var _knownVoteIds = null;
    var _knownAlertIds = null;
    var _knownAsistIds = null;
    var _knownChatIds = {};

    function computeVotosSig(list) {
        if (!list || list.length === 0) return 'empty';
        return list.length + '#' + list.map(function (r) {
            return [
                r.id, r.junta_numero, r.cantidad_votos, r.votos_blancos, r.votos_nulos,
                r.pref_l1, r.pref_l4, r.pref_l7, r.pref_l63, r.pref_blancos, r.pref_nulos,
                r.alc_l1, r.alc_l4, r.alc_l7, r.alc_l63, r.alc_l105,
                r.cu_l1, r.cu_l4, r.cu_l7, r.cu_l1718, r.cu_l63, r.cu_l105, r.cu_blancos, r.cu_nulos,
                r.cr_l1, r.cr_l4, r.cr_l7, r.cr_l1718, r.cr_l63, r.cr_l105, r.cr_blancos, r.cr_nulos,
                r.jp_l1, r.jp_l7, r.jp_l124, r.jp_l1718, r.jp_l63, r.jp_l105, r.jp_blancos, r.jp_nulos,
                r.total_sufragantes, r.establecimiento, r.observaciones, r.evidencia_url, r.created_at
            ].join(':');
        }).join('|');
    }

    function computeAsistSig(list) {
        if (!list || list.length === 0) return 'empty';
        return list.length + '#' + list.map(function (a) {
            return a.id + ':' + a.establecimiento + ':' + a.latitud + ':' + a.longitud + ':' + a.created_at;
        }).join('|');
    }

    function computeUsersSig(list) {
        if (!list || list.length === 0) return 'empty';
        return list.length + '#' + list.map(function (u) {
            return u.id + ':' + u.username + ':' + u.role;
        }).join('|');
    }

    function computeAlertasSig(list) {
        if (!list || list.length === 0) return 'empty';
        return list.length + '#' + list.map(function (a) {
            return a.id + ':' + a.resuelta + ':' + a.created_at;
        }).join('|');
    }

    function checkNewVotesAndNotify(records) {
        if (!records) return;
        if (_knownVoteIds === null) {
            _knownVoteIds = {};
            records.forEach(function (r) { if (r.id != null) _knownVoteIds[String(r.id)] = true; });
            return;
        }
        var newlyArrived = [];
        records.forEach(function (r) {
            if (r.id != null && !_knownVoteIds[String(r.id)]) {
                _knownVoteIds[String(r.id)] = true;
                newlyArrived.push(r);
            }
        });
        if (newlyArrived.length > 0) {
            var latest = newlyArrived[0];
            audioDing.play().catch(function () { });
            if (window._isTVMode) _playTVFanfare();
            var title = newlyArrived.length === 1
                ? 'Nueva acta — Mesa ' + latest.junta_numero
                : newlyArrived.length + ' nuevas actas recibidas';
            var body = newlyArrived.length === 1
                ? 'Se reportan ' + (latest.cantidad_votos || 0) + ' votos en ' + (latest.establecimiento || 'Recinto registrado')
                : 'Última: Mesa ' + latest.junta_numero + ' (' + (latest.cantidad_votos || 0) + ' votos)';
            showToast(title + ' (' + (latest.cantidad_votos || 0) + ' votos)', 'success');
            sendPushNotification(title, { body: body, icon: 'https://cdn-icons-png.flaticon.com/512/190/190411.png' });
        }
    }

    function checkNewAlertsAndNotify(alertas) {
        if (!alertas) return;
        if (_knownAlertIds === null) {
            _knownAlertIds = {};
            alertas.forEach(function (a) { if (a.id != null) _knownAlertIds[String(a.id)] = true; });
            return;
        }
        var fresh = [];
        alertas.forEach(function (a) {
            if (a.id != null && !_knownAlertIds[String(a.id)]) {
                _knownAlertIds[String(a.id)] = true;
                fresh.push(a);
            }
        });
        if (fresh.length > 0) {
            var a = fresh[0];
            audioSiren.loop = true;
            audioSiren.play().catch(function () { });
            var alertText = document.getElementById('sos-alert-text');
            var alertBanner = document.getElementById('sos-alert-banner');
            if (alertText) alertText.textContent = 'Recinto: ' + (a.establecimiento || 'Sin especificar') + (a.mensaje ? ' — ' + a.mensaje : '');
            if (alertBanner) alertBanner.style.display = 'block';
            sendPushNotification('ALERTA SOS', { body: (a.establecimiento || '') + ': ' + (a.mensaje || ''), icon: 'https://cdn-icons-png.flaticon.com/512/564/564276.png' });
        }
    }

    function checkNewAsistenciasAndNotify(asistencias) {
        if (!asistencias) return;
        if (_knownAsistIds === null) {
            _knownAsistIds = {};
            asistencias.forEach(function (a) { if (a.id != null) _knownAsistIds[String(a.id)] = true; });
            return;
        }
        var fresh = [];
        asistencias.forEach(function (a) {
            if (a.id != null && !_knownAsistIds[String(a.id)]) {
                _knownAsistIds[String(a.id)] = true;
                fresh.push(a);
            }
        });
        if (fresh.length > 0) {
            var latest = fresh[0];
            var uname = (latest.usuarios && latest.usuarios.username) ? latest.usuarios.username : 'Delegado';
            showToast('Asistencia confirmada: ' + uname + ' — ' + (latest.establecimiento || 'Recinto'), 'success');
        }
    }

    function notifyLiveUpdate(kind, meta) {
        if (!_syncChannel) return;
        try {
            _syncChannel.send({
                type: 'broadcast',
                event: 'data-updated',
                payload: { kind: kind || 'all', meta: meta || null, ts: Date.now() }
            });
        } catch (e) {
            console.log('Broadcast send skipped:', e);
        }
    }

    function scheduleLiveSync(kind) {
        if (_liveSyncTimer) clearTimeout(_liveSyncTimer);
        _liveSyncTimer = setTimeout(function () {
            _liveSyncTimer = null;
            runLiveSync(kind);
        }, 200);
    }

    async function runLiveSync(kind) {
        if (!navigator.onLine) return;
        if (_isSyncing) {
            _pendingSync = true;
            return;
        }
        _isSyncing = true;
        try {
            if (window._isTVMode) {
                await window._refreshTV(true);
            } else if (currentView === 'admin') {
                await fetchAdminData(true);
            } else if (currentView === 'base') {
                await fetchDashboardData(true);
            }
            if (currentUser && (kind === 'chat' || kind === 'poll' || kind === 'focus')) {
                await syncChatMessagesSilent();
            }
        } catch (e) {
            console.error('Error en sincronización automática:', e);
        } finally {
            _isSyncing = false;
            if (_pendingSync) {
                _pendingSync = false;
                scheduleLiveSync('pending');
            }
        }
    }

    function setupRealtime() {
        // Limpiar canales previos si se está reconectando
        if (_rtChannels.length > 0) {
            _rtChannels.forEach(function (ch) {
                try { supabase.removeChannel(ch); } catch (e) { }
            });
            _rtChannels = [];
        }

        function handleStatus(status) {
            if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                if (!_rtReconnectTimer && navigator.onLine) {
                    _rtReconnectTimer = setTimeout(function () {
                        _rtReconnectTimer = null;
                        setupRealtime();
                        runLiveSync('reconnect');
                    }, 4000);
                }
            }
        }

        // 1. Canal Broadcast (funciona incluso sin publicación postgres_changes habilitada)
        _syncChannel = supabase.channel('cne-live-sync', {
            config: { broadcast: { self: false } }
        })
            .on('broadcast', { event: 'data-updated' }, function (msg) {
                var kind = (msg && msg.payload && msg.payload.kind) ? msg.payload.kind : 'all';
                scheduleLiveSync(kind);
            })
            .subscribe(handleStatus);
        _rtChannels.push(_syncChannel);

        // 2. Canal Postgres Changes para la tabla votos
        var chVotos = supabase.channel('votos-live')
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'votos'
            }, function () {
                scheduleLiveSync('votos');
            })
            .subscribe();
        _rtChannels.push(chVotos);

        // 3. Canal Postgres Changes para Alertas SOS
        var chAlertas = supabase.channel('alertas-live')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'alertas' }, function () {
                scheduleLiveSync('alertas');
            })
            .subscribe();
        _rtChannels.push(chAlertas);

        // 4. Canal Postgres Changes para Asistencias
        var chAsist = supabase.channel('asistencias-live')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'asistencias' }, function () {
                scheduleLiveSync('asistencias');
            })
            .subscribe();
        _rtChannels.push(chAsist);

        // 5. Canal Postgres Changes para Chat
        var chChat = supabase.channel('chat-live')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mensajes' }, function () {
                scheduleLiveSync('chat');
            })
            .subscribe();
        _rtChannels.push(chChat);
    }

    function startLivePolling() {
        if (_livePollInterval) clearInterval(_livePollInterval);
        // Respaldo automático cada 4 segundos (solo actualiza el DOM si detecta cambios reales)
        _livePollInterval = setInterval(function () {
            if (document.hidden || !navigator.onLine) return;
            if (window._isTVMode || currentView === 'admin' || currentView === 'base') {
                runLiveSync('poll');
            }
        }, 4000);

        document.addEventListener('visibilitychange', function () {
            if (!document.hidden) runLiveSync('focus');
        });
        window.addEventListener('focus', function () {
            runLiveSync('focus');
        });
    }

    try {
        var stored = localStorage.getItem('appUser');
        if (stored) {
            var parsed = JSON.parse(stored);
            if (parsed && parsed.role) {
                currentUser = parsed;
                navigate(parsed.role);
            } else {
                localStorage.removeItem('appUser');
            }
        }
    } catch (e2) {
        localStorage.removeItem('appUser');
    }

    // Activar Realtime + Broadcast + Polling inteligente siempre
    setupRealtime();
    startLivePolling();
    fetchAlertasActivas(); // Primera carga de alertas


    // ================================================
    // LOGIN
    // ================================================
    // ================================================
    // MOTOR DE SONIDO (Web Audio API)
    // ================================================
    var _audioCtx = null;
    function _getAudioCtx() {
        if (!_audioCtx) _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (_audioCtx.state === 'suspended') _audioCtx.resume();
        return _audioCtx;
    }
    // Habilitar audio tras primer click (politica de navegadores)
    document.addEventListener('click', function () { _getAudioCtx(); }, { once: true });

    // Un "pop" muy suave para notificaciones normales
    var audioDing = {
        play: function () {
            return new Promise(function (resolve) {
                try {
                    var ctx = _getAudioCtx();
                    var o = ctx.createOscillator(); var g = ctx.createGain();
                    o.connect(g); g.connect(ctx.destination);
                    o.type = 'sine';
                    o.frequency.setValueAtTime(600, ctx.currentTime);
                    g.gain.setValueAtTime(0, ctx.currentTime);
                    g.gain.linearRampToValueAtTime(0.1, ctx.currentTime + 0.02);
                    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
                    o.start(ctx.currentTime); o.stop(ctx.currentTime + 0.2);
                    resolve();
                } catch (e) { resolve(); }
            });
        }
    };

    var _sirenInterval = null;
    var _sirenTimeout = null;
    // Un doble-tap suave para SOS (nada de sirenas estridentes)
    var audioSiren = {
        loop: true,
        play: function () {
            return new Promise(function (resolve) {
                try {
                    var ctx = _getAudioCtx();
                    var burst = function () {
                        var t = ctx.currentTime;
                        // Primer tap
                        var o1 = ctx.createOscillator(); var g1 = ctx.createGain();
                        o1.connect(g1); g1.connect(ctx.destination);
                        o1.type = 'sine'; o1.frequency.setValueAtTime(400, t);
                        g1.gain.setValueAtTime(0, t);
                        g1.gain.linearRampToValueAtTime(0.15, t + 0.02);
                        g1.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
                        o1.start(t); o1.stop(t + 0.2);

                        // Segundo tap
                        var o2 = ctx.createOscillator(); var g2 = ctx.createGain();
                        o2.connect(g2); g2.connect(ctx.destination);
                        o2.type = 'sine'; o2.frequency.setValueAtTime(400, t + 0.2);
                        g2.gain.setValueAtTime(0, t + 0.2);
                        g2.gain.linearRampToValueAtTime(0.15, t + 0.22);
                        g2.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
                        o2.start(t + 0.2); o2.stop(t + 0.4);
                    };
                    burst();
                    if (audioSiren.loop && !_sirenInterval) {
                        _sirenInterval = setInterval(burst, 1200);
                        if (_sirenTimeout) clearTimeout(_sirenTimeout);
                        _sirenTimeout = setTimeout(function () {
                            audioSiren.pause();
                        }, 3000);
                    }
                    resolve();
                } catch (e) { resolve(); }
            });
        },
        pause: function () {
            if (_sirenInterval) { clearInterval(_sirenInterval); _sirenInterval = null; }
            if (_sirenTimeout) { clearTimeout(_sirenTimeout); _sirenTimeout = null; }
        }
    };

    // Un acorde muy sutil para Modo TV
    function _playTVFanfare() {
        try {
            var ctx = _getAudioCtx();
            [440, 554, 659].forEach(function (freq, i) { // A mayor suave
                var o = ctx.createOscillator(); var g = ctx.createGain();
                o.connect(g); g.connect(ctx.destination);
                var t = ctx.currentTime + i * 0.08;
                o.type = 'sine';
                o.frequency.setValueAtTime(freq, t);
                g.gain.setValueAtTime(0, t);
                g.gain.linearRampToValueAtTime(0.05, t + 0.05); // Volumen muy bajo (0.05)
                g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
                o.start(t); o.stop(t + 0.5);
            });
        } catch (e) { }
    }

    // ================================================
    // ACEPTACIÓN LEGAL (Términos + Privacidad)
    // ================================================
    var LEGAL_KEY_TERMINOS = 'legal_terminos_accepted';
    var LEGAL_KEY_PRIVACIDAD = 'legal_privacidad_accepted';

    function updateLoginButtonState() {
        var chkT = document.getElementById('chk-terminos');
        var chkP = document.getElementById('chk-privacidad');
        var btn = document.getElementById('btn-login');
        if (!chkT || !chkP || !btn) return;
        var allChecked = chkT.checked && chkP.checked;
        btn.disabled = !allChecked;
        btn.style.opacity = allChecked ? '1' : '0.5';
        btn.style.cursor = allChecked ? 'pointer' : 'not-allowed';
        btn.style.transform = 'scale(1)';
    }

    function restoreLegalBoxes() {
        var chkT = document.getElementById('chk-terminos');
        var chkP = document.getElementById('chk-privacidad');
        var acceptedT = false;
        var acceptedP = false;
        try {
            acceptedT = localStorage.getItem(LEGAL_KEY_TERMINOS) === 'true';
            acceptedP = localStorage.getItem(LEGAL_KEY_PRIVACIDAD) === 'true';
        } catch (e) { }
        if (chkT) chkT.checked = acceptedT;
        if (chkP) chkP.checked = acceptedP;
        updateLoginButtonState();
    }

    // Restaurar estado guardado al cargar (una vez aceptado no vuelve a pedirse)
    restoreLegalBoxes();

    window._checkLegalBoxes = function () {
        var chkT = document.getElementById('chk-terminos');
        var chkP = document.getElementById('chk-privacidad');
        try {
            if (chkT) localStorage.setItem(LEGAL_KEY_TERMINOS, chkT.checked ? 'true' : 'false');
            if (chkP) localStorage.setItem(LEGAL_KEY_PRIVACIDAD, chkP.checked ? 'true' : 'false');
        } catch (e) { }
        updateLoginButtonState();
    };

    window._openLegal = function (type) {
        var modalId = type === 'terminos' ? 'modal-terminos' : 'modal-privacidad';
        var modal = document.getElementById(modalId);
        if (modal) modal.style.display = 'block';
    };

    // Cerrar modales legales al hacer clic en el fondo
    document.addEventListener('click', function (e) {
        var modalT = document.getElementById('modal-terminos');
        var modalP = document.getElementById('modal-privacidad');
        if (e.target === modalT) modalT.style.display = 'none';
        if (e.target === modalP) modalP.style.display = 'none';
    });

    function showLoginError(msg) {
        var box = document.getElementById('login-error-msg');
        if (box) {
            box.textContent = msg;
            box.style.display = 'block';
        }
        showToast(msg, 'error');
    }

    function clearLoginError() {
        var box = document.getElementById('login-error-msg');
        if (box) {
            box.textContent = '';
            box.style.display = 'none';
        }
    }

    ['login-email', 'login-password'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.addEventListener('input', clearLoginError);
    });

    async function login() {
        var username = document.getElementById('login-email').value.trim();
        var password = document.getElementById('login-password').value;
        var btn = document.getElementById('btn-login');

        clearLoginError();

        if (!username || !password) {
            showLoginError('Complete usuario y contraseña');
            return;
        }

        btn.disabled = true;
        btn.textContent = 'Iniciando...';

        try {
            var result = await supabase
                .from('usuarios')
                .select('*')
                .eq('username', username)
                .eq('password', password)
                .single();

            if (result.error) {
                if (result.error.code === 'PGRST116') {
                    showLoginError('Contraseña incorrecta');
                    return;
                }
                throw new Error('No se pudo conectar con el servidor');
            }
            if (!result.data) {
                showLoginError('Contraseña incorrecta');
                return;
            }

            currentUser = result.data;
            localStorage.setItem('appUser', JSON.stringify(result.data));
            showToast('Bienvenido, ' + result.data.username);
            document.getElementById('form-login').reset();
            restoreLegalBoxes();
            requestNotificationPermission(); // Pedir permisos al loguear
            navigate(result.data.role);

        } catch (err) {
            console.error('Login error:', err);
            showLoginError('Error de conexión. Intente nuevamente.');
        } finally {
            btn.textContent = 'Ingresar';
            updateLoginButtonState();
        }
    }

    // ================================================
    // CERRAR SESIÓN
    // ================================================
    function logout() {
        localStorage.removeItem('appUser');
        currentUser = null;

        var panel = document.getElementById('chat-panel');
        if (panel) panel.classList.remove('active');
        var fab = document.getElementById('chat-fab');
        if (fab) fab.style.display = 'none';

        // Mantener el estado guardado de las casillas legales
        restoreLegalBoxes();

        navigate('auth');
        showToast('Sesión cerrada');
    }

    // ================================================
    // CREAR USUARIO (ADMIN)
    // ================================================
    async function adminCreateUser(e) {
        e.preventDefault();
        var username = document.getElementById('new-username').value.trim();
        var password = document.getElementById('new-password').value;
        var role = document.getElementById('new-role').value;
        var btn = e.target.querySelector('button[type="submit"]');

        btn.disabled = true;
        btn.textContent = 'Creando...';

        try {
            var res = await supabase
                .from('usuarios')
                .insert([{ username: username, password: password, role: role }]);

            if (res.error) {
                if (res.error.code === '23505') throw new Error('Ese nombre de usuario ya existe');
                throw res.error;
            }

            showToast('Usuario "' + username + '" creado exitosamente');
            e.target.reset();
            notifyLiveUpdate('usuarios');
            fetchAdminData(true);
        } catch (err) {
            console.error('Error creando usuario:', err);
            showToast('Error: ' + err.message, 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Crear Usuario';
        }
    }

    // ================================================
    // GPS & SOS
    // ================================================
    var _lastKnownLoc = null;

    function getLocation(maxWaitMs) {
        var hardTimeout = maxWaitMs || 15000;
        return new Promise(function (resolve) {
            if (!navigator.geolocation) {
                return resolve(_lastKnownLoc ? { lat: _lastKnownLoc.lat, lon: _lastKnownLoc.lon, error: null } : { lat: null, lon: null, error: 'unsupported' });
            }
            var settled = false;
            function done(res) {
                if (settled) return;
                settled = true;
                clearTimeout(safetyTimer);
                if (res && res.lat !== null && res.lon !== null) {
                    _lastKnownLoc = { lat: res.lat, lon: res.lon };
                }
                resolve(res);
            }
            // Seguro duro para que nunca se quede colgado si el navegador/SO no responde
            var safetyTimer = setTimeout(function () {
                if (_lastKnownLoc) {
                    done({ lat: _lastKnownLoc.lat, lon: _lastKnownLoc.lon, error: null });
                } else {
                    done({ lat: null, lon: null, error: 3 });
                }
            }, hardTimeout);

            var primaryTimeout = Math.min(8000, Math.max(2500, Math.floor(hardTimeout * 0.6)));
            var fallbackTimeout = Math.max(2000, hardTimeout - primaryTimeout);

            navigator.geolocation.getCurrentPosition(
                function (pos) {
                    done({ lat: pos.coords.latitude, lon: pos.coords.longitude, error: null });
                },
                function (err1) {
                    if (err1 && err1.code === 1) {
                        return done({ lat: null, lon: null, error: 1 });
                    }
                    navigator.geolocation.getCurrentPosition(
                        function (pos2) {
                            done({ lat: pos2.coords.latitude, lon: pos2.coords.longitude, error: null });
                        },
                        function (err2) {
                            if (_lastKnownLoc) {
                                done({ lat: _lastKnownLoc.lat, lon: _lastKnownLoc.lon, error: null });
                            } else {
                                done({ lat: null, lon: null, error: err2 ? err2.code : (err1 ? err1.code : 'unknown') });
                            }
                        },
                        { enableHighAccuracy: false, timeout: fallbackTimeout, maximumAge: 60000 }
                    );
                },
                { enableHighAccuracy: true, timeout: primaryTimeout, maximumAge: 30000 }
            );
        });
    }

    window._reportarSOS = async function () {
        if (!currentUser) return showToast('Sesión expirada', 'error');
        var est = document.getElementById('establecimiento-mesa').value || document.getElementById('asistencia-establecimiento').value || 'Desconocido';
        var msg = prompt('🚨 ALERTA SOS: ¿Cuál es la emergencia en el recinto ' + est + '?');
        if (!msg) return;

        showToast('📍 Obteniendo ubicación GPS...', 'success');
        var loc = await getLocation();

        try {
            var ins = await supabase.from('alertas').insert([{
                user_id: currentUser.id,
                establecimiento: est,
                mensaje: msg,
                latitud: loc.lat,
                longitud: loc.lon
            }]);
            if (ins.error) throw ins.error;
            notifyLiveUpdate('alertas');
            showToast('Alerta SOS enviada. La sede ha sido notificada.', 'success');
        } catch (e) {
            showToast('Error al enviar SOS: ' + e.message, 'error');
        }
    };

    // ================================================
    // SUBIR Y COMPRIMIR ARCHIVO
    // ================================================
    async function compressImage(file) {
        if (!file || !file.type || !file.type.match(/^image\//)) return file; // Si es PDF o no es imagen, no comprimir
        return new Promise(function (resolve) {
            var settled = false;
            function finish(out) {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(out || file);
            }
            var timer = setTimeout(function () { finish(file); }, 10000);

            try {
                var reader = new FileReader();
                reader.onerror = function () { finish(file); };
                reader.onload = function (e) {
                    var img = new Image();
                    img.onerror = function () { finish(file); };
                    img.onload = function () {
                        try {
                            var canvas = document.createElement('canvas');
                            var ctx = canvas.getContext('2d');
                            var MAX_WIDTH = 1200;
                            var MAX_HEIGHT = 1200;
                            var width = img.width;
                            var height = img.height;

                            if (width > height && width > MAX_WIDTH) {
                                height *= MAX_WIDTH / width;
                                width = MAX_WIDTH;
                            } else if (height > MAX_HEIGHT) {
                                width *= MAX_HEIGHT / height;
                                height = MAX_HEIGHT;
                            }

                            canvas.width = Math.max(1, Math.round(width));
                            canvas.height = Math.max(1, Math.round(height));
                            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                            canvas.toBlob(function (blob) {
                                if (!blob) return finish(file);
                                var baseName = (file.name || 'acta').replace(/\.[^.]+$/, '') + '.jpg';
                                finish(new File([blob], baseName, { type: 'image/jpeg', lastModified: Date.now() }));
                            }, 'image/jpeg', 0.8);
                        } catch (errCanvas) {
                            finish(file);
                        }
                    };
                    img.src = e.target.result;
                };
                reader.readAsDataURL(file);
            } catch (errReader) {
                finish(file);
            }
        });
    }

    function fileToBase64(file) {
        return new Promise(function (resolve, reject) {
            var reader = new FileReader();
            reader.onloadend = function () { resolve(reader.result); };
            reader.onerror = function () { reject(new Error('No se pudo leer el archivo adjunto.')); };
            reader.readAsDataURL(file);
        });
    }

    async function uploadFile(file, alreadyCompressed) {
        var finalFile = alreadyCompressed ? file : await compressImage(file);
        var rawExt = (finalFile.name && finalFile.name.indexOf('.') !== -1) ? finalFile.name.split('.').pop().toLowerCase() : 'jpg';
        var fileExt = rawExt.replace(/[^a-z0-9]/g, '') || 'jpg';
        var fileName = Math.random().toString(36).substring(2) + '-' + Date.now() + '.' + fileExt;
        var filePath = 'actas/' + fileName;
        var up = await supabase.storage.from('evidencias').upload(filePath, finalFile);
        if (up.error) throw up.error;
        var pub = supabase.storage.from('evidencias').getPublicUrl(filePath);
        return pub.data.publicUrl;
    }

    // ================================================
    window._reportarAsistencia = async function () {
        var estInput = document.getElementById('asistencia-establecimiento');
        var estMesa = document.getElementById('establecimiento-mesa');
        var est = (estInput && estInput.value.trim()) || (estMesa && estMesa.value.trim()) || '';
        if (!est) { showToast('Ingrese el nombre del recinto electoral', 'error'); return; }
        if (!currentUser) { showToast('Sesión expirada', 'error'); return; }

        var btn = document.getElementById('btn-asistencia');
        var statusEl = document.getElementById('asistencia-status');
        btn.disabled = true;
        btn.textContent = 'Obteniendo ubicación GPS...';

        var loc = await getLocation();

        if (loc.lat === null || loc.lon === null) {
            btn.disabled = false;
            btn.textContent = 'Confirmar Asistencia';
            if (loc.error === 1) {
                showToast('Permita el acceso a la ubicación (GPS) en su navegador para marcarse en el mapa.', 'error');
            } else {
                showToast('No se pudo obtener la ubicación GPS. Active la ubicación e intente nuevamente.', 'error');
            }
            return;
        }

        btn.textContent = 'Registrando asistencia...';

        try {
            var payload = {
                user_id: currentUser.id,
                establecimiento: est,
                latitud: loc.lat,
                longitud: loc.lon
            };
            var ins = await supabase.from('asistencias').insert([payload]);
            if (ins.error) throw ins.error;

            // Verificar que la tabla asistencias permita lectura (RLS SELECT) para el mapa
            var verifyRead = await supabase.from('asistencias').select('id').eq('user_id', currentUser.id).limit(1);
            if (!verifyRead.error && (!verifyRead.data || verifyRead.data.length === 0)) {
                console.warn('La asistencia se guardó pero Supabase bloqueó SELECT en la tabla asistencias (revisar política RLS).');
                showToast('Asistencia guardada, pero falta permiso de lectura (RLS SELECT) en la tabla asistencias de Supabase.', 'error');
            } else {
                showToast('Asistencia confirmada y marcada en el mapa', 'success');
            }

            // Precargar el recinto en Paso 2 si está vacío
            if (estMesa && !estMesa.value.trim()) estMesa.value = est;

            notifyLiveUpdate('asistencias');

            if (statusEl) {
                var hora = new Date().toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
                statusEl.textContent = 'Ubicación registrada en ' + est + ' (' + hora + ')';
                statusEl.style.display = 'block';
            }

            btn.disabled = false;
            btn.textContent = 'Actualizar Ubicación';
            refreshAttendanceMap();
        } catch (e) {
            console.error('Error registrando asistencia:', e);
            showToast('Error al registrar asistencia: ' + e.message, 'error');
            btn.disabled = false;
            btn.textContent = 'Confirmar Asistencia';
        }
    };

    // ================================================
    // ENVIAR VOTO
    // ================================================
    function showMesaSubmitError(msg, focusEl) {
        var box = document.getElementById('mesa-submit-error');
        if (box) {
            box.textContent = msg;
            box.style.display = 'block';
        }
        showToast(msg, 'error');
        if (focusEl && typeof focusEl.scrollIntoView === 'function') {
            focusEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            if (typeof focusEl.focus === 'function') focusEl.focus();
        }
    }

    function clearMesaSubmitError() {
        var box = document.getElementById('mesa-submit-error');
        if (box) {
            box.textContent = '';
            box.style.display = 'none';
        }
    }

    async function submitVote(e) {
        e.preventDefault();
        clearMesaSubmitError();

        var formEl = document.getElementById('form-mesa');
        var estEl = document.getElementById('establecimiento-mesa');
        var juntaEl = document.getElementById('numero-junta');
        var generoEl = document.getElementById('genero-junta');
        var totalEl = document.getElementById('total-sufragantes');
        var fileInput = document.getElementById('evidencia-archivo');
        var btnSubmit = document.getElementById('btn-submit-mesa') || (formEl && formEl.querySelector('button[type="submit"]'));

        var establecimiento = estEl ? estEl.value.trim() : '';
        var juntaNum = parseInt(juntaEl ? juntaEl.value : '', 10);
        var genero = generoEl ? generoEl.value : '';
        var votos = parseInt(document.getElementById('cantidad-votos').value, 10) || 0;
        var blancos = parseInt(document.getElementById('votos-blancos').value, 10) || 0;
        var nulos = parseInt(document.getElementById('votos-nulos').value, 10) || 0;
        var total = parseInt(totalEl ? totalEl.value : '', 10) || 0;
        var observaciones = document.getElementById('observaciones').value.trim();

        // Prefecto
        var prefL1 = parseInt((document.getElementById('pref-l1') || {}).value, 10) || 0;
        var prefL4 = parseInt(document.getElementById('pref-l4').value, 10) || 0;
        var prefL7 = parseInt(document.getElementById('pref-l7').value, 10) || 0;
        var prefL63 = parseInt(document.getElementById('pref-l63').value, 10) || 0;
        var prefBlancos = parseInt(document.getElementById('pref-blancos').value, 10) || 0;
        var prefNulos = parseInt(document.getElementById('pref-nulos').value, 10) || 0;

        // Alcalde (otros candidatos)
        var alcL1 = parseInt(document.getElementById('alc-l1').value, 10) || 0;
        var alcL4 = parseInt(document.getElementById('alc-l4').value, 10) || 0;
        var alcL7 = parseInt(document.getElementById('alc-l7').value, 10) || 0;
        var alcL63 = parseInt(document.getElementById('alc-l63').value, 10) || 0;
        var alcL105 = parseInt(document.getElementById('alc-l105').value, 10) || 0;

        // Concejales Urbanos
        var cuL1 = parseInt(document.getElementById('cu-l1').value, 10) || 0;
        var cuL4 = parseInt(document.getElementById('cu-l4').value, 10) || 0;
        var cuL7 = parseInt(document.getElementById('cu-l7').value, 10) || 0;
        var cuL1718 = parseInt(document.getElementById('cu-l1718').value, 10) || 0;
        var cuL63 = parseInt(document.getElementById('cu-l63').value, 10) || 0;
        var cuL105 = parseInt(document.getElementById('cu-l105').value, 10) || 0;
        var cuBlancos = parseInt(document.getElementById('cu-blancos').value, 10) || 0;
        var cuNulos = parseInt(document.getElementById('cu-nulos').value, 10) || 0;

        // Concejales Rurales
        var crL1 = parseInt(document.getElementById('cr-l1').value, 10) || 0;
        var crL4 = parseInt(document.getElementById('cr-l4').value, 10) || 0;
        var crL7 = parseInt(document.getElementById('cr-l7').value, 10) || 0;
        var crL1718 = parseInt(document.getElementById('cr-l1718').value, 10) || 0;
        var crL63 = parseInt(document.getElementById('cr-l63').value, 10) || 0;
        var crL105 = parseInt(document.getElementById('cr-l105').value, 10) || 0;
        var crBlancos = parseInt(document.getElementById('cr-blancos').value, 10) || 0;
        var crNulos = parseInt(document.getElementById('cr-nulos').value, 10) || 0;

        // Junta Parroquial
        var jpL1 = parseInt((document.getElementById('jp-l1') || {}).value, 10) || 0;
        var jpL7 = parseInt((document.getElementById('jp-l7') || {}).value, 10) || 0;
        var jpL124 = parseInt((document.getElementById('jp-l124') || {}).value, 10) || 0;
        var jpL1718 = parseInt((document.getElementById('jp-l1718') || {}).value, 10) || 0;
        var jpL63 = parseInt((document.getElementById('jp-l63') || {}).value, 10) || 0;
        var jpL105 = parseInt((document.getElementById('jp-l105') || {}).value, 10) || 0;
        var jpBlancos = parseInt((document.getElementById('jp-blancos') || {}).value, 10) || 0;
        var jpNulos = parseInt((document.getElementById('jp-nulos') || {}).value, 10) || 0;

        // Validaciones explícitas y visibles
        if (!currentUser) { showToast('Su sesión ha expirado', 'error'); logout(); return; }
        if (!establecimiento) { showMesaSubmitError('Ingrese el establecimiento de votación.', estEl); return; }
        if (!juntaNum || juntaNum < 1) { showMesaSubmitError('Ingrese un número de junta válido.', juntaEl); return; }
        if (!genero) { showMesaSubmitError('Seleccione el género de la junta.', generoEl); return; }
        if (!total || total < 1) { showMesaSubmitError('Ingrese el total de sufragantes (padrón de la mesa).', totalEl); return; }
        if (!fileInput || !fileInput.files || !fileInput.files.length) {
            showMesaSubmitError('Debe adjuntar la fotografía o PDF del acta.', document.querySelector('.file-upload-wrapper'));
            return;
        }

        // Anti-fraud validation
        var sum = votos + blancos + nulos;
        if (sum > total) {
            var msg = 'INCONSISTENCIA DETECTADA:\n' +
                'Votos (' + votos + ') + Blancos (' + blancos + ') + Nulos (' + nulos + ') = ' + sum + '\n' +
                'El Padrón es de ' + total + '.\n\n' +
                'Hay ' + (sum - total) + ' votos de más. ¿Desea enviar este registro con alerta de inconsistencia?';
            if (!confirm(msg)) return;
            observaciones = '[ALERTA: Inconsistencia Numérica] ' + observaciones;
        }

        if (btnSubmit) {
            btnSubmit.disabled = true;
            btnSubmit.textContent = 'Enviando resultados...';
        }

        try {
            // GPS rápido (máx 4s) o usa la ubicación ya guardada al confirmar asistencia
            var loc = await getLocation(4000);
            var compressedFile = await compressImage(fileInput.files[0]);

            // OFFLINE MODE: Si no hay internet, guardar en cola local
            if (!navigator.onLine) {
                var b64 = await fileToBase64(compressedFile);
                var queue = JSON.parse(localStorage.getItem('offlineVotesQueue') || '[]');
                queue.push({
                    establecimiento: establecimiento,
                    junta_numero: juntaNum,
                    genero: genero,
                    cantidad_votos: votos,
                    votos_blancos: blancos,
                    votos_nulos: nulos,
                    total_sufragantes: total,
                    latitud: loc.lat,
                    longitud: loc.lon,
                    observaciones: observaciones + ' [Enviado Offline]',
                    user_id: currentUser.id,
                    // Prefecto
                    pref_l1: prefL1, pref_l4: prefL4, pref_l7: prefL7, pref_l63: prefL63,
                    pref_blancos: prefBlancos, pref_nulos: prefNulos,
                    // Alcalde
                    alc_l1: alcL1, alc_l4: alcL4, alc_l7: alcL7,
                    alc_l63: alcL63, alc_l105: alcL105,
                    // Concejales Urbanos
                    cu_l1: cuL1, cu_l4: cuL4, cu_l7: cuL7, cu_l1718: cuL1718, cu_l63: cuL63, cu_l105: cuL105,
                    cu_blancos: cuBlancos, cu_nulos: cuNulos,
                    // Concejales Rurales
                    cr_l1: crL1, cr_l4: crL4, cr_l7: crL7, cr_l1718: crL1718, cr_l63: crL63, cr_l105: crL105,
                    cr_blancos: crBlancos, cr_nulos: crNulos,
                    // Junta Parroquial
                    jp_l1: jpL1, jp_l7: jpL7, jp_l124: jpL124, jp_l1718: jpL1718, jp_l63: jpL63, jp_l105: jpL105,
                    jp_blancos: jpBlancos, jp_nulos: jpNulos,
                    evidencia_b64: b64,
                    fileName: compressedFile.name
                });
                localStorage.setItem('offlineVotesQueue', JSON.stringify(queue));
                showToast('Sin conexión: resultados guardados en cola local. Se enviarán al volver la señal.', 'success');
                if (formEl) formEl.reset();
                document.getElementById('genero-junta').value = '';
                document.getElementById('file-name').textContent = 'Seleccione o adjunte un archivo';
                document.querySelector('.file-upload-wrapper').classList.remove('has-file');
                return;
            }

            // 1. Verificar duplicados (por junta y género)
            var chk = await supabase.from('votos').select('id, evidencia_url').eq('junta_numero', juntaNum).eq('genero', genero).limit(1);
            var existingId = null;
            if (!chk.error && chk.data && chk.data.length > 0) {
                var confirmUpdate = confirm('La Junta ' + juntaNum + ' (' + genero + ') ya ha sido reportada. ¿Desea sobreescribir la información anterior?');
                if (!confirmUpdate) {
                    return;
                }
                existingId = chk.data[0].id;
            }

            if (btnSubmit) btnSubmit.textContent = 'Subiendo evidencia...';
            var publicUrl = await uploadFile(compressedFile, true);

            if (btnSubmit) btnSubmit.textContent = 'Guardando resultados...';
            var payload = {
                establecimiento: establecimiento,
                junta_numero: juntaNum,
                genero: genero,
                cantidad_votos: votos,
                votos_blancos: blancos,
                votos_nulos: nulos,
                total_sufragantes: total,
                latitud: loc.lat,
                longitud: loc.lon,
                observaciones: observaciones,
                evidencia_url: publicUrl,
                user_id: currentUser.id,
                // Prefecto
                pref_l1: prefL1, pref_l4: prefL4, pref_l7: prefL7, pref_l63: prefL63,
                pref_blancos: prefBlancos, pref_nulos: prefNulos,
                // Alcalde (otros)
                alc_l1: alcL1, alc_l4: alcL4, alc_l7: alcL7,
                alc_l63: alcL63, alc_l105: alcL105,
                // Concejales Urbanos
                cu_l1: cuL1, cu_l4: cuL4, cu_l7: cuL7, cu_l1718: cuL1718, cu_l63: cuL63, cu_l105: cuL105,
                cu_blancos: cuBlancos, cu_nulos: cuNulos,
                // Concejales Rurales
                cr_l1: crL1, cr_l4: crL4, cr_l7: crL7, cr_l1718: crL1718, cr_l63: crL63, cr_l105: crL105,
                cr_blancos: crBlancos, cr_nulos: crNulos,
                // Junta Parroquial
                jp_l1: jpL1, jp_l7: jpL7, jp_l124: jpL124, jp_l1718: jpL1718, jp_l63: jpL63, jp_l105: jpL105,
                jp_blancos: jpBlancos, jp_nulos: jpNulos
            };

            if (existingId) {
                var upd = await supabase.from('votos').update(payload).eq('id', existingId);
                if (upd.error) throw upd.error;
                notifyLiveUpdate('votos', { junta: juntaNum });
                showToast('Resultados actualizados correctamente');
            } else {
                var ins = await supabase.from('votos').insert([payload]);
                if (ins.error) throw ins.error;
                notifyLiveUpdate('votos', { junta: juntaNum });
                showToast('Resultados enviados correctamente');
            }

            if (formEl) formEl.reset();
            document.getElementById('genero-junta').value = '';
            document.getElementById('file-name').textContent = 'Seleccione o adjunte un archivo';
            document.querySelector('.file-upload-wrapper').classList.remove('has-file');
        } catch (err) {
            console.error('Error al subir:', err);
            var errMsg = (err && err.message) ? err.message : 'Intente nuevamente.';
            if ((err && (err.code === '42703' || err.code === 'PGRST204')) || /pref_l1|jp_/i.test(errMsg)) {
                showMesaSubmitError('Faltan las columnas nuevas (Prefecto L1 / Junta Parroquial) en la base de datos. Ejecute el SQL de actualización en Supabase.');
            } else {
                showMesaSubmitError('Error al enviar resultados: ' + errMsg);
            }
        } finally {
            if (btnSubmit) {
                btnSubmit.disabled = false;
                btnSubmit.textContent = 'Enviar Resultados';
            }
        }
    }

    // ================================================
    // DASHBOARD & ADMIN STATE
    // ================================================
    var PAGE_SIZE = 10;
    var baseData = [];
    var baseFiltered = [];
    var basePage = 1;

    var usersData = [];
    var usersFiltered = [];
    var usersPage = 1;

    var TOTAL_JUNTAS = 100; // Valor por defecto para la barra de progreso

    // ================================================
    // DASHBOARD (EQUIPO BASE)
    // ================================================
    function renderAlertasUI(alertasList) {
        var pnlBase = document.getElementById('panel-alertas-base');
        var lstBase = document.getElementById('lista-alertas-base');
        var pnlAdmin = document.getElementById('panel-alertas-admin');
        var lstAdmin = document.getElementById('lista-alertas-admin');

        window._activeAlerts = alertasList || [];

        if (!alertasList || alertasList.length === 0) {
            if (pnlBase) pnlBase.style.display = 'none';
            if (pnlAdmin) pnlAdmin.style.display = 'none';
            if (lstBase) lstBase.innerHTML = '';
            if (lstAdmin) lstAdmin.innerHTML = '';
            return;
        }

        var htmlAlertas = '';
        alertasList.forEach(function (a) {
            var d = new Date(a.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            htmlAlertas += '<div style="background: var(--surface); padding: 10px 14px; border-radius: 4px; border: 1px solid var(--surface-border); border-left: 4px solid var(--danger); display: flex; justify-content: space-between; align-items: center; gap: 10px;">' +
                '<div><strong>' + a.establecimiento + '</strong> <span style="color:var(--text-muted); font-size:0.8rem;">(' + d + ')</span><br><span style="color:var(--text-muted); font-size:0.86rem;">' + a.mensaje + '</span></div>' +
                '<button class="btn btn-secondary btn-small" onclick="window._resolverAlerta(\'' + a.id + '\')">Marcar Resuelta</button>' +
                '</div>';
        });

        if (pnlBase && lstBase) { pnlBase.style.display = 'block'; lstBase.innerHTML = htmlAlertas; }
        if (pnlAdmin && lstAdmin) { pnlAdmin.style.display = 'block'; lstAdmin.innerHTML = htmlAlertas; }
    }

    async function fetchAlertasActivas() {
        var res = await supabase.from('alertas').select('*, usuarios(username)').eq('resuelta', false).order('created_at', { ascending: false });
        if (res.error) return;
        var list = res.data || [];
        checkNewAlertsAndNotify(list);
        renderAlertasUI(list);
        refreshSOSMap();
    }
    window.fetchAlertasActivas = fetchAlertasActivas;

    window._resolverAlerta = async function (id) {
        if (!confirm('¿Seguro que esta emergencia fue resuelta?')) return;
        await supabase.from('alertas').update({ resuelta: true }).eq('id', id);
        notifyLiveUpdate('alertas');
        _lastAlertasSig = null;
        fetchAlertasActivas();
    };

    function getSkeletonTableRows(cols) {
        var html = '';
        for (var i = 0; i < 5; i++) {
            html += '<tr class="animate-row" style="animation-delay:' + (i * 50) + 'ms">';
            for (var j = 0; j < cols; j++) {
                html += '<td><div class="skeleton skeleton-row"></div></td>';
            }
            html += '</tr>';
        }
        return html;
    }

    async function fetchDashboardData(silent) {
        var tbody = document.getElementById('registros-tbody');
        if (!silent && tbody) tbody.innerHTML = getSkeletonTableRows(6);

        try {
            var [res, asistRes, alertasRes] = await Promise.all([
                supabase.from('votos').select('*, usuarios(username)').order('created_at', { ascending: false }),
                supabase.from('asistencias').select('*, usuarios(username)').order('created_at', { ascending: false }),
                supabase.from('alertas').select('*, usuarios(username)').eq('resuelta', false).order('created_at', { ascending: false })
            ]);
            if (res.error) throw res.error;
            var newVotos = res.data || [];
            var newAsist = (asistRes && asistRes.data) ? asistRes.data : [];
            var newAlertas = (alertasRes && alertasRes.data) ? alertasRes.data : [];

            var vSig = computeVotosSig(newVotos);
            var aSig = computeAsistSig(newAsist);
            var alSig = computeAlertasSig(newAlertas);

            var votosChanged = vSig !== _lastVotosSig;
            var asistChanged = aSig !== _lastAsistSig;
            var alertasChanged = alSig !== _lastAlertasSig;

            checkNewVotesAndNotify(newVotos);
            checkNewAsistenciasAndNotify(newAsist);
            checkNewAlertsAndNotify(newAlertas);

            if (silent && !votosChanged && !asistChanged && !alertasChanged) {
                return;
            }

            _lastVotosSig = vSig;
            _lastAsistSig = aSig;
            _lastAlertasSig = alSig;

            baseData = newVotos;
            window._latestAsistencias = newAsist;

            if (votosChanged || !silent) {
                var searchTerm = document.getElementById('base-search-votos') ? document.getElementById('base-search-votos').value.toLowerCase() : '';
                if (searchTerm) {
                    baseFiltered = baseData.filter(function (r) {
                        var text = ('Mesa ' + r.junta_numero + ' ' + (r.establecimiento || '') + ' ' + (r.observaciones || '')).toLowerCase();
                        return text.includes(searchTerm);
                    });
                } else {
                    baseFiltered = baseData.slice();
                }

                if (!silent) basePage = 1;
                updateBaseStats(baseData);
                renderDashboardTable();
                updateTicker(baseData);
            }

            if (alertasChanged || !silent) {
                renderAlertasUI(newAlertas);
            }

            if (votosChanged || asistChanged || alertasChanged || !silent) {
                renderMap('map-base', baseData, window._activeAlerts || [], window._latestAsistencias, !!silent);
            }
        } catch (err) {
            if (!silent && tbody) tbody.innerHTML = '<tr><td colspan="5" style="color:red;text-align:center;">Error: ' + err.message + '</td></tr>';
        }
    }

    function updateBaseStats(records) {
        var totalVotos = records.reduce(function (s, r) { return s + (r.cantidad_votos || 0); }, 0);
        animateNumber('total-votos', totalVotos);
        animateNumber('total-mesas', records.length);

        // Progress bar
        var progressPercent = Math.min(100, Math.round((records.length / TOTAL_JUNTAS) * 100));
        var pText = document.getElementById('base-progress-text');
        var pFill = document.getElementById('base-progress-fill');
        if (pText && pFill) {
            pText.textContent = records.length + '/' + TOTAL_JUNTAS + ' (' + progressPercent + '%)';
            pFill.style.width = progressPercent + '%';
        }
        renderScoreboard(records);
    }

    // ================================================
    // MARCADOR POR DIGNIDAD
    // ================================================
    var _currentTab = 'alcalde';

    window._switchTab = function (tab) {
        _currentTab = tab;
        var panels = ['alcalde', 'prefecto', 'cu', 'cr', 'jp'];
        panels.forEach(function (p) {
            var panel = document.getElementById('panel-' + p);
            var btn = document.getElementById('tab-' + p);
            if (!panel || !btn) return;
            if (p === tab) {
                panel.style.display = 'block';
                btn.style.color = 'var(--primary)';
                btn.style.fontWeight = '700';
                btn.style.borderBottom = '3px solid var(--primary)';
                btn.style.marginBottom = '-2px';
            } else {
                panel.style.display = 'none';
                btn.style.color = 'var(--text-muted)';
                btn.style.fontWeight = '600';
                btn.style.borderBottom = 'none';
                btn.style.marginBottom = '0';
            }
        });
        // Update table headers too
        renderTableHeaders(tab);
        renderDashboardTable();
    };

    function renderTableHeaders(tab) {
        var thead = document.getElementById('base-table-head');
        if (!thead) return;
        var configs = {
            alcalde: [
                { label: 'Fabián (L17-18)', color: 'var(--text)' },
                { label: 'L1 Lucero' }, { label: 'L12-4 Ponce' }, { label: 'L7 Jácome' },
                { label: 'L63 Castillo' }, { label: 'L105 Proaño' },
                { label: 'Blancos' }, { label: 'Nulos' }
            ],
            prefecto: [
                { label: 'L1 Chulde' }, { label: 'L12-4 Romo' }, { label: 'L7 Poso' }, { label: 'L63 J. Robles' },
                { label: 'Blancos' }, { label: 'Nulos' }
            ],
            cu: [
                { label: 'L1' }, { label: 'L12-4' }, { label: 'L7' },
                { label: 'L17-18', color: 'var(--text)' }, { label: 'L63' }, { label: 'L105' },
                { label: 'Blancos' }, { label: 'Nulos' }
            ],
            cr: [
                { label: 'L1' }, { label: 'L12-4' }, { label: 'L7' },
                { label: 'L17-18', color: 'var(--text)' }, { label: 'L63' }, { label: 'L105' },
                { label: 'Blancos' }, { label: 'Nulos' }
            ],
            jp: [
                { label: 'L1' }, { label: 'L7' }, { label: 'L12-4' },
                { label: 'L17-18', color: 'var(--text)' }, { label: 'L63' }, { label: 'L105' },
                { label: 'Blancos' }, { label: 'Nulos' }
            ]
        };
        var cols = configs[tab] || configs.alcalde;
        var colspan = cols.length + 4; // mesa + hora + gps + acta
        thead.innerHTML = '<th>Mesa / Establ.</th>' +
            cols.map(function (c) {
                return '<th' + (c.color ? ' style="color:' + c.color + '; font-weight:900;"' : '') + '>' + c.label + '</th>';
            }).join('') +
            '<th>Hora</th><th>GPS</th><th>Acta</th>';
    }

    function renderScoreboard(records) {
        var alcalde = [
            { label: 'Fabián Robles', sub: 'Lista 17-18', color: '#3b82f6', key: 'cantidad_votos', highlight: true },
            { label: 'Raúl Lucero', sub: 'Lista 1', color: '#ef4444', key: 'alc_l1' },
            { label: 'Andrés Ponce', sub: 'Lista 12-4', color: '#f59e0b', key: 'alc_l4' },
            { label: 'Gabriel Jácome', sub: 'Lista 7', color: '#10b981', key: 'alc_l7' },
            { label: 'Rubén Castillo', sub: 'Lista 63', color: '#8b5cf6', key: 'alc_l63' },
            { label: 'Javier Proaño', sub: 'Lista 105', color: '#ec4899', key: 'alc_l105' },
        ];
        var prefecto = [
            { label: 'Segundo Chulde', sub: 'Lista 1', color: '#ef4444', key: 'pref_l1' },
            { label: 'Edison Romo', sub: 'Lista 12-4', color: '#f59e0b', key: 'pref_l4' },
            { label: 'Lucia Poso', sub: 'Lista 7', color: '#10b981', key: 'pref_l7' },
            { label: 'Julio Robles', sub: 'Lista 63', color: '#8b5cf6', key: 'pref_l63' },
        ];
        var concUrb = [
            { label: 'Lista 1', color: '#ef4444', key: 'cu_l1' },
            { label: 'Lista 12-4', color: '#f59e0b', key: 'cu_l4' },
            { label: 'Lista 7', color: '#10b981', key: 'cu_l7' },
            { label: 'Lista 17-18', color: '#3b82f6', key: 'cu_l1718', highlight: true },
            { label: 'Lista 63', color: '#8b5cf6', key: 'cu_l63' },
            { label: 'Lista 105', color: '#ec4899', key: 'cu_l105' },
        ];
        var concRur = [
            { label: 'Lista 1', color: '#ef4444', key: 'cr_l1' },
            { label: 'Lista 12-4', color: '#f59e0b', key: 'cr_l4' },
            { label: 'Lista 7', color: '#10b981', key: 'cr_l7' },
            { label: 'Lista 17-18', color: '#3b82f6', key: 'cr_l1718', highlight: true },
            { label: 'Lista 63', color: '#8b5cf6', key: 'cr_l63' },
            { label: 'Lista 105', color: '#ec4899', key: 'cr_l105' },
        ];
        var juntaParr = [
            { label: 'Lista 1', color: '#ef4444', key: 'jp_l1' },
            { label: 'Lista 7', color: '#10b981', key: 'jp_l7' },
            { label: 'Lista 12 - 4', color: '#f59e0b', key: 'jp_l124' },
            { label: 'Lista 17 - 18', color: '#3b82f6', key: 'jp_l1718', highlight: true },
            { label: 'Lista 63', color: '#8b5cf6', key: 'jp_l63' },
            { label: 'Lista 105', color: '#ec4899', key: 'jp_l105' },
        ];

        function buildBar(containerId, candidates) {
            var el = document.getElementById(containerId);
            if (!el) return;
            var totals = candidates.map(function (c) {
                return records.reduce(function (s, r) { return s + (r[c.key] || 0); }, 0);
            });
            var max = Math.max.apply(null, totals) || 1;
            el.innerHTML = '';
            candidates.forEach(function (c, i) {
                var pct = Math.round((totals[i] / max) * 100);
                var border = c.highlight ? '2px solid ' + c.color : '1px solid var(--surface-border)';
                el.innerHTML += `
                <div style="display:flex; align-items:center; gap:10px; padding:8px 10px; border-radius:10px; border:${border}; background:${c.highlight ? 'rgba(59,130,246,0.06)' : 'transparent'}">
                    <div style="width:110px; font-size:0.8rem; font-weight:${c.highlight ? '800' : '600'}; color:${c.highlight ? c.color : 'var(--text)'}; flex-shrink:0;">
                        ${c.label}${c.sub ? '<br><span style="font-size:0.65rem; color:var(--text-muted); font-weight:400;">' + c.sub + '</span>' : ''}
                    </div>
                    <div style="flex:1; background:var(--surface-border); border-radius:6px; height:12px; overflow:hidden;">
                        <div style="height:100%; width:${pct}%; background:${c.color}; border-radius:6px; transition:width 0.8s cubic-bezier(.4,0,.2,1);"></div>
                    </div>
                    <div style="width:55px; text-align:right; font-size:0.9rem; font-weight:800; color:${c.color}; flex-shrink:0;">${totals[i].toLocaleString()}</div>
                </div>`;
            });
        }

        buildBar('scores-alcalde', alcalde);
        buildBar('scores-prefecto', prefecto);
        buildBar('scores-cu', concUrb);
        buildBar('scores-cr', concRur);
        buildBar('scores-jp', juntaParr);
    }

    function renderDashboardTable() {
        var tbody = document.getElementById('registros-tbody');
        if (!tbody) return;
        tbody.innerHTML = '';

        if (baseFiltered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="12" style="text-align:center; padding:20px; color:var(--text-muted); font-style:italic;">No hay registros encontrados.</td></tr>';
            updatePagination('votos', 1, 1);
            return;
        }

        var totalPages = Math.ceil(baseFiltered.length / PAGE_SIZE);
        if (basePage > totalPages) basePage = totalPages;
        if (basePage < 1) basePage = 1;

        var start = (basePage - 1) * PAGE_SIZE;
        var end = start + PAGE_SIZE;
        var pageData = baseFiltered.slice(start, end);

        var tab = _currentTab || 'alcalde';

        pageData.forEach(function (rec, idx) {
            var t = new Date(rec.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            var genText = rec.genero === 'Masculino' ? ' (M)' : (rec.genero === 'Femenino' ? ' (F)' : '');

            var mapLink = (rec.latitud && rec.longitud)
                ? '<a href="https://www.google.com/maps/search/?api=1&query=' + rec.latitud + ',' + rec.longitud + '" target="_blank" style="color:var(--text); font-size:0.78rem; font-weight:600; text-decoration:underline;" title="Ver en Mapa">Mapa</a>'
                : '<span style="color:var(--text-muted); font-size:0.8rem;">—</span>';

            var recB64 = btoa(encodeURIComponent(JSON.stringify(rec)));
            var actaBtn = '<div style="display:flex;gap:4px;"><button class="btn-view-doc" style="flex:1;" onclick="window._openModal(\'' + rec.evidencia_url + '\')">Ver Acta</button>' +
                '<button class="btn btn-danger btn-small" style="padding:4px 8px; font-size:0.75rem; border-radius:4px;" onclick="window._generateImpugnacion(\'' + recB64 + '\')" title="Generar Impugnación">Impugnar</button></div>';

            var mesaCell = '<td><strong>Mesa ' + rec.junta_numero + genText + '</strong><br><span style="color:var(--text-muted);font-size:0.75rem;">' + (rec.establecimiento || '—') + '</span></td>';
            var timeCell = '<td style="color:var(--text-muted);font-size:0.85rem;">' + t + '</td>';

            var dataCells = '';

            if (tab === 'alcalde') {
                var isFabian = true; // highlight main candidate column
                dataCells =
                    '<td style="color:#3b82f6; font-weight:900; font-size:1rem;">' + (rec.cantidad_votos || 0) + '</td>' +
                    '<td>' + (rec.alc_l1 || 0) + '</td>' +
                    '<td>' + (rec.alc_l4 || 0) + '</td>' +
                    '<td>' + (rec.alc_l7 || 0) + '</td>' +
                    '<td>' + (rec.alc_l63 || 0) + '</td>' +
                    '<td>' + (rec.alc_l105 || 0) + '</td>' +
                    '<td style="color:var(--text-muted);">' + (rec.votos_blancos || 0) + '</td>' +
                    '<td style="color:var(--danger);">' + (rec.votos_nulos || 0) + '</td>';
            } else if (tab === 'prefecto') {
                dataCells =
                    '<td>' + (rec.pref_l1 || 0) + '</td>' +
                    '<td>' + (rec.pref_l4 || 0) + '</td>' +
                    '<td>' + (rec.pref_l7 || 0) + '</td>' +
                    '<td>' + (rec.pref_l63 || 0) + '</td>' +
                    '<td style="color:var(--text-muted);">' + (rec.pref_blancos || 0) + '</td>' +
                    '<td style="color:var(--danger);">' + (rec.pref_nulos || 0) + '</td>';
            } else if (tab === 'cu') {
                dataCells =
                    '<td>' + (rec.cu_l1 || 0) + '</td>' +
                    '<td>' + (rec.cu_l4 || 0) + '</td>' +
                    '<td>' + (rec.cu_l7 || 0) + '</td>' +
                    '<td style="color:#3b82f6; font-weight:800;">' + (rec.cu_l1718 || 0) + '</td>' +
                    '<td>' + (rec.cu_l63 || 0) + '</td>' +
                    '<td>' + (rec.cu_l105 || 0) + '</td>' +
                    '<td style="color:var(--text-muted);">' + (rec.cu_blancos || 0) + '</td>' +
                    '<td style="color:var(--danger);">' + (rec.cu_nulos || 0) + '</td>';
            } else if (tab === 'cr') {
                dataCells =
                    '<td>' + (rec.cr_l1 || 0) + '</td>' +
                    '<td>' + (rec.cr_l4 || 0) + '</td>' +
                    '<td>' + (rec.cr_l7 || 0) + '</td>' +
                    '<td style="color:#3b82f6; font-weight:800;">' + (rec.cr_l1718 || 0) + '</td>' +
                    '<td>' + (rec.cr_l63 || 0) + '</td>' +
                    '<td>' + (rec.cr_l105 || 0) + '</td>' +
                    '<td style="color:var(--text-muted);">' + (rec.cr_blancos || 0) + '</td>' +
                    '<td style="color:var(--danger);">' + (rec.cr_nulos || 0) + '</td>';
            } else if (tab === 'jp') {
                dataCells =
                    '<td>' + (rec.jp_l1 || 0) + '</td>' +
                    '<td>' + (rec.jp_l7 || 0) + '</td>' +
                    '<td>' + (rec.jp_l124 || 0) + '</td>' +
                    '<td style="color:#3b82f6; font-weight:800;">' + (rec.jp_l1718 || 0) + '</td>' +
                    '<td>' + (rec.jp_l63 || 0) + '</td>' +
                    '<td>' + (rec.jp_l105 || 0) + '</td>' +
                    '<td style="color:var(--text-muted);">' + (rec.jp_blancos || 0) + '</td>' +
                    '<td style="color:var(--danger);">' + (rec.jp_nulos || 0) + '</td>';
            }

            var tr = document.createElement('tr');
            tr.className = 'animate-row';
            tr.style.animationDelay = (idx * 50) + 'ms';
            tr.innerHTML = mesaCell + dataCells + timeCell +
                '<td style="text-align:center;">' + mapLink + '</td>' +
                '<td>' + actaBtn + '</td>';
            tbody.appendChild(tr);
        });

        updatePagination('votos', basePage, totalPages);
        updateTicker(baseData);
    }

    // Pagination helper
    function updatePagination(prefix, current, total) {
        var pInfo = document.getElementById(prefix + '-page-info');
        var pPrev = document.getElementById(prefix + '-prev');
        var pNext = document.getElementById(prefix + '-next');
        if (!pInfo || !pPrev || !pNext) return;

        pInfo.textContent = 'Página ' + current + ' de ' + total;
        pPrev.disabled = current <= 1;
        pNext.disabled = current >= total;

        pPrev.onclick = function () {
            if (prefix === 'votos') { basePage--; renderDashboardTable(); }
            if (prefix === 'users') { usersPage--; renderUsersTable(); }
            if (prefix === 'admin-votos') { adminVotosPage--; renderAdminDashboardTable(); }
        };
        pNext.onclick = function () {
            if (prefix === 'votos') { basePage++; renderDashboardTable(); }
            if (prefix === 'users') { usersPage++; renderUsersTable(); }
            if (prefix === 'admin-votos') { adminVotosPage++; renderAdminDashboardTable(); }
        };
    }

    // Setup base search listener
    var baseSearchInput = document.getElementById('base-search-votos');
    if (baseSearchInput) {
        baseSearchInput.addEventListener('input', function () {
            var term = this.value.toLowerCase();
            baseFiltered = baseData.filter(function (r) {
                var text = ('Mesa ' + r.junta_numero + ' ' + (r.genero || '') + ' ' + (r.establecimiento || '') + ' ' + (r.observaciones || '')).toLowerCase();
                return text.includes(term);
            });
            basePage = 1;
            renderDashboardTable();
        });
    }

    window._exportarExcelAvanzado = async function () {
        if (typeof ExcelJS === 'undefined' || typeof saveAs === 'undefined') {
            showToast('Librerías Excel no cargadas aún.', 'error'); return;
        }
        if (baseFiltered.length === 0) return showToast('No hay datos para exportar', 'error');

        var btn = document.querySelector('button[onclick="window._exportarExcelAvanzado()"]');
        var oldText = btn ? btn.textContent : 'Exportar Excel';
        if (btn) { btn.disabled = true; btn.textContent = 'Generando...'; }

        try {
            var wb = new ExcelJS.Workbook();
            wb.creator = 'App CNE';
            wb.created = new Date();

            // Hoja 1: Resumen
            var ws1 = wb.addWorksheet('Resumen Ejecutivo');
            ws1.columns = [{ width: 25 }, { width: 20 }];
            ws1.getCell('A1').value = 'REPORTE EJECUTIVO DE ESCRUTINIO';
            ws1.getCell('A1').font = { size: 16, bold: true, color: { argb: 'FFFFFFFF' } };
            ws1.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
            ws1.mergeCells('A1:E1');

            var totalVotos = baseFiltered.reduce(function (s, r) { return s + r.cantidad_votos; }, 0);
            var totalBlancos = baseFiltered.reduce(function (s, r) { return s + (r.votos_blancos || 0); }, 0);
            var totalNulos = baseFiltered.reduce(function (s, r) { return s + (r.votos_nulos || 0); }, 0);

            ws1.getCell('A3').value = 'Total Votos Fabián:';
            ws1.getCell('B3').value = totalVotos;
            ws1.getCell('B3').font = { bold: true, color: { argb: 'FF3B82F6' }, size: 14 };

            ws1.getCell('A4').value = 'Votos en Blanco:';
            ws1.getCell('B4').value = totalBlancos;

            ws1.getCell('A5').value = 'Votos Nulos:';
            ws1.getCell('B5').value = totalNulos;

            ws1.getCell('A6').value = 'Mesas Reportadas:';
            ws1.getCell('B6').value = baseFiltered.length + ' de ' + TOTAL_JUNTAS;

            // Gráfico
            var canvas = document.getElementById('chart-distribucion');
            if (canvas) {
                var imgData = canvas.toDataURL('image/png');
                var imgId = wb.addImage({ base64: imgData, extension: 'png' });
                ws1.addImage(imgId, {
                    tl: { col: 0, row: 8 },
                    ext: { width: 500, height: 300 }
                });
            }

            // Hoja 2: Datos
            var ws2 = wb.addWorksheet('Datos de Mesas');
            ws2.columns = [
                { header: 'Ingresado Por', key: 'usr', width: 15 },
                { header: 'Junta', key: 'junta', width: 10 },
                { header: 'Género', key: 'gen', width: 15 },
                { header: 'Recinto/Establecimiento', key: 'est', width: 35 },
                { header: 'Votos Fabián (Alc L17-18)', key: 'votos', width: 20 },
                { header: 'Alc L1 Lucero', key: 'alcl1', width: 14 },
                { header: 'Alc L12-4 Ponce', key: 'alcl4', width: 16 },
                { header: 'Alc L7 Jácome', key: 'alcl7', width: 14 },
                { header: 'Alc L63 Castillo', key: 'alcl63', width: 14 },
                { header: 'Alc L105 Proaño', key: 'alcl105', width: 14 },
                { header: 'Blancos Alc.', key: 'bla', width: 12 },
                { header: 'Nulos Alc.', key: 'nul', width: 12 },
                { header: 'Pref L1 Chulde', key: 'prefl1', width: 14 },
                { header: 'Pref L12-4 Romo', key: 'prefl4', width: 16 },
                { header: 'Pref L7 Poso', key: 'prefl7', width: 14 },
                { header: 'Pref L63 Robles', key: 'prefl63', width: 14 },
                { header: 'Blancos Pref.', key: 'prefbla', width: 12 },
                { header: 'Nulos Pref.', key: 'prefnul', width: 12 },
                { header: 'CU L1', key: 'cul1', width: 10 },
                { header: 'CU L12-4', key: 'cul4', width: 12 },
                { header: 'CU L7', key: 'cul7', width: 10 },
                { header: 'CU L17-18', key: 'cul1718', width: 12 },
                { header: 'CU L63', key: 'cul63', width: 10 },
                { header: 'CU L105', key: 'cul105', width: 10 },
                { header: 'Blancos CU', key: 'cubla', width: 12 },
                { header: 'Nulos CU', key: 'cunul', width: 12 },
                { header: 'CR L1', key: 'crl1', width: 10 },
                { header: 'CR L12-4', key: 'crl4', width: 12 },
                { header: 'CR L7', key: 'crl7', width: 10 },
                { header: 'CR L17-18', key: 'crl1718', width: 12 },
                { header: 'CR L63', key: 'crl63', width: 10 },
                { header: 'CR L105', key: 'crl105', width: 10 },
                { header: 'Blancos CR', key: 'crbla', width: 12 },
                { header: 'Nulos CR', key: 'crnul', width: 12 },
                { header: 'JP L1', key: 'jpl1', width: 10 },
                { header: 'JP L7', key: 'jpl7', width: 10 },
                { header: 'JP L12-4', key: 'jpl124', width: 10 },
                { header: 'JP L17-18', key: 'jpl1718', width: 12 },
                { header: 'JP L63', key: 'jpl63', width: 10 },
                { header: 'JP L105', key: 'jpl105', width: 10 },
                { header: 'Blancos JP', key: 'jpbla', width: 12 },
                { header: 'Nulos JP', key: 'jpnul', width: 12 },
                { header: 'Total Padrón', key: 'pad', width: 15 },
                { header: 'Latitud', key: 'lat', width: 15 },
                { header: 'Longitud', key: 'lon', width: 15 },
                { header: 'Observaciones', key: 'obs', width: 40 },
                { header: 'Fecha', key: 'fecha', width: 20 },
                { header: 'Evidencia', key: 'url', width: 30 }
            ];

            ws2.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
            ws2.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
            ws2.autoFilter = 'A1:AV1';

            baseFiltered.forEach(function (r) {
                var usrName = (r.usuarios && r.usuarios.username) ? r.usuarios.username : 'Desconocido';
                ws2.addRow({
                    usr: usrName,
                    junta: r.junta_numero,
                    gen: r.genero || '',
                    est: r.establecimiento || '',
                    votos: r.cantidad_votos,
                    alcl1: r.alc_l1 || 0, alcl4: r.alc_l4 || 0, alcl7: r.alc_l7 || 0,
                    alcl63: r.alc_l63 || 0, alcl105: r.alc_l105 || 0,
                    bla: r.votos_blancos || 0,
                    nul: r.votos_nulos || 0,
                    prefl1: r.pref_l1 || 0, prefl4: r.pref_l4 || 0, prefl7: r.pref_l7 || 0, prefl63: r.pref_l63 || 0,
                    prefbla: r.pref_blancos || 0, prefnul: r.pref_nulos || 0,
                    cul1: r.cu_l1 || 0, cul4: r.cu_l4 || 0, cul7: r.cu_l7 || 0,
                    cul1718: r.cu_l1718 || 0, cul63: r.cu_l63 || 0, cul105: r.cu_l105 || 0,
                    cubla: r.cu_blancos || 0, cunul: r.cu_nulos || 0,
                    crl1: r.cr_l1 || 0, crl4: r.cr_l4 || 0, crl7: r.cr_l7 || 0,
                    crl1718: r.cr_l1718 || 0, crl63: r.cr_l63 || 0, crl105: r.cr_l105 || 0,
                    crbla: r.cr_blancos || 0, crnul: r.cr_nulos || 0,
                    jpl1: r.jp_l1 || 0, jpl7: r.jp_l7 || 0, jpl124: r.jp_l124 || 0,
                    jpl1718: r.jp_l1718 || 0, jpl63: r.jp_l63 || 0, jpl105: r.jp_l105 || 0,
                    jpbla: r.jp_blancos || 0, jpnul: r.jp_nulos || 0,
                    pad: r.total_sufragantes || 0,
                    lat: r.latitud || '', lon: r.longitud || '',
                    obs: r.observaciones || '',
                    fecha: new Date(r.created_at).toLocaleString(),
                    url: r.evidencia_url
                });
            });

            var buffer = await wb.xlsx.writeBuffer();
            var blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            saveAs(blob, 'Reporte_Escrutinio.xlsx');
            showToast('Excel generado exitosamente', 'success');

        } catch (e) {
            console.error('Error ExcelJS:', e);
            showToast('Error al generar Excel: ' + e.message, 'error');
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = oldText; }
        }
    };

    // Ticker Update
    function updateTicker(records) {
        if (!records || records.length === 0) return;
        var tickerHTML = '';
        var recent = records.slice(0, 10);
        recent.forEach(function (r) {
            var estText = r.establecimiento ? ' (' + r.establecimiento + ')' : '';
            var obsIcon = r.observaciones ? ' ⚠️ Novedad' : '';
            var genIcon = r.genero === 'Masculino' ? '♂️ ' : (r.genero === 'Femenino' ? '♀️ ' : '');
            tickerHTML += '<span class="ticker-item">🟢 Mesa ' + r.junta_numero + ' ' + genIcon + estText + ' reporta <strong>' + r.cantidad_votos + ' votos</strong>' + obsIcon + '</span> • ';
        });

        var tBase = document.getElementById('base-ticker-content');
        var tAdmin = document.getElementById('admin-ticker-content');
        if (tBase) tBase.innerHTML = tickerHTML;
        if (tAdmin) tAdmin.innerHTML = tickerHTML;
    }

    // Alias for old renderDashboard
    async function renderDashboard() {
        await fetchDashboardData();
    }

    function animateNumber(id, end) {
        var obj = document.getElementById(id);
        if (!obj) return;
        var start = parseInt((obj.textContent || '0').replace(/\D/g, ''), 10) || 0;
        if (start === end) {
            obj.textContent = end.toLocaleString();
            return;
        }
        var dur = 600, ts = null;
        var step = function (t) {
            if (!ts) ts = t;
            var p = Math.min((t - ts) / dur, 1);
            var val = Math.round(start + (end - start) * (1 - Math.pow(1 - p, 3)));
            obj.textContent = val.toLocaleString();
            if (p < 1) window.requestAnimationFrame(step); else obj.textContent = end.toLocaleString();
        };
        window.requestAnimationFrame(step);
    }

    window._openModal = function (url) {
        var mb = document.getElementById('modal-body-content');
        mb.innerHTML = '';
        if (url.toLowerCase().includes('.pdf')) {
            var iframe = document.createElement('iframe');
            iframe.src = url; mb.appendChild(iframe);
        } else {
            var img = document.createElement('img');
            img.src = url; img.alt = 'Acta'; mb.appendChild(img);
        }
        document.getElementById('modal-evidencia').classList.add('active');
    };

    window._closeModal = function () {
        document.getElementById('modal-evidencia').classList.remove('active');
        setTimeout(function () { document.getElementById('modal-body-content').innerHTML = ''; }, 300);
    };

    function showToast(msg, type) {
        var t = document.getElementById('toast');
        t.textContent = msg;
        t.className = 'toast show ' + (type || 'success');
        setTimeout(function () { t.className = 'toast'; }, 3000);
    }

    window.app = { logout: logout };

    // ================================================
    // ADMIN DASHBOARD
    // ================================================
    var adminChart = null;
    var distChart = null;
    var globalAdminFilter = null; // para filtrar por recinto

    var adminVotosData = [];
    var adminVotosFiltered = [];
    var adminVotosPage = 1;

    // Tabs Scoreboard Admin
    var _admCurrentTab = 'alcalde';
    window._admSwitchTab = function (tab) {
        _admCurrentTab = tab;
        ['alcalde', 'prefecto', 'cu', 'cr', 'jp'].forEach(function (p) {
            var panel = document.getElementById('adm-panel-' + p);
            var btn = document.getElementById('adm-tab-' + p);
            if (!panel || !btn) return;
            if (p === tab) {
                panel.style.display = 'block';
                btn.style.color = 'var(--primary)';
                btn.style.fontWeight = '700';
                btn.style.borderBottom = '3px solid var(--primary)';
                btn.style.marginBottom = '-2px';
            } else {
                panel.style.display = 'none';
                btn.style.color = 'var(--text-muted)';
                btn.style.fontWeight = '600';
                btn.style.borderBottom = 'none';
                btn.style.marginBottom = '0';
            }
        });
    };

    // Tabs Tabla Admin
    var _admTableCurrentTab = 'alcalde';
    window._admTableTab = function (tab) {
        _admTableCurrentTab = tab;
        ['alcalde', 'prefecto', 'cu', 'cr', 'jp'].forEach(function (p) {
            var btn = document.getElementById('adm-ttab-' + p);
            if (!btn) return;
            if (p === tab) {
                btn.style.background = 'var(--primary)';
                btn.style.color = '#fff';
                btn.style.borderColor = 'var(--primary)';
            } else {
                btn.style.background = 'transparent';
                btn.style.color = 'var(--text-muted)';
                btn.style.borderColor = 'var(--surface-border)';
            }
        });
        renderAdminTableHeaders(tab);
        renderAdminDashboardTable();
    };

    function renderAdminTableHeaders(tab) {
        var thead = document.getElementById('admin-table-head');
        if (!thead) return;
        var configs = {
            alcalde: [
                { label: 'Fabián (L17-18)', color: 'var(--text)' },
                { label: 'L1 Lucero' }, { label: 'L12-4 Ponce' }, { label: 'L7 Jácome' },
                { label: 'L63 Cast.' }, { label: 'L105 Proaño' },
                { label: 'Blancos' }, { label: 'Nulos' }
            ],
            prefecto: [
                { label: 'L1 Chulde' }, { label: 'L12-4 Romo' }, { label: 'L7 Poso' }, { label: 'L63 Robles' },
                { label: 'Blancos' }, { label: 'Nulos' }
            ],
            cu: [
                { label: 'L1' }, { label: 'L12-4' }, { label: 'L7' }, { label: 'L17-18', color: 'var(--text)' },
                { label: 'L63' }, { label: 'L105' }, { label: 'Blancos' }, { label: 'Nulos' }
            ],
            cr: [
                { label: 'L1' }, { label: 'L12-4' }, { label: 'L7' }, { label: 'L17-18', color: 'var(--text)' },
                { label: 'L63' }, { label: 'L105' }, { label: 'Blancos' }, { label: 'Nulos' }
            ],
            jp: [
                { label: 'L1' }, { label: 'L7' }, { label: 'L12-4' }, { label: 'L17-18', color: 'var(--text)' },
                { label: 'L63' }, { label: 'L105' }, { label: 'Blancos' }, { label: 'Nulos' }
            ]
        };
        var c = configs[tab] || configs.alcalde;
        var html = '<th>Mesa / Establ.</th>';
        c.forEach(function (col) {
            var st = col.color ? ' style="color:' + col.color + '; font-weight:900;"' : '';
            html += '<th' + st + '>' + col.label + '</th>';
        });
        html += '<th>Padrón</th><th>Hora</th><th>GPS</th><th>Acta</th><th>Usuario</th>';
        thead.innerHTML = html;
    }

    function renderAdminScoreboard(records) {
        var createBars = function (containerId, barsData, maxVal) {
            var container = document.getElementById(containerId);
            if (!container) return;
            var html = '';
            barsData.forEach(function (b) {
                var pct = maxVal > 0 ? (b.val / maxVal) * 100 : 0;
                var color = b.color || '#3b82f6';
                html += '<div style="margin-bottom:6px;">' +
                    '<div style="display:flex; justify-content:space-between; font-size:0.8rem; font-weight:600; margin-bottom:2px; color:var(--text);">' +
                    '<span>' + b.label + '</span><span>' + b.val.toLocaleString() + '</span>' +
                    '</div>' +
                    '<div style="height:6px; background:var(--surface-border); border-radius:3px; overflow:hidden;">' +
                    '<div style="height:100%; width:' + pct + '%; background:' + color + '; border-radius:3px;"></div>' +
                    '</div>' +
                    '</div>';
            });
            container.innerHTML = html;
        };

        var alc_f = records.reduce(function (s, r) { return s + (r.cantidad_votos || 0); }, 0);
        var alc_1 = records.reduce(function (s, r) { return s + (r.alc_l1 || 0); }, 0);
        var alc_4 = records.reduce(function (s, r) { return s + (r.alc_l4 || 0); }, 0);
        var alc_7 = records.reduce(function (s, r) { return s + (r.alc_l7 || 0); }, 0);
        var alc_63 = records.reduce(function (s, r) { return s + (r.alc_l63 || 0); }, 0);
        var alc_105 = records.reduce(function (s, r) { return s + (r.alc_l105 || 0); }, 0);
        var maxAlc = Math.max(alc_f, alc_1, alc_4, alc_7, alc_63, alc_105) || 1;

        createBars('adm-scores-alcalde', [
            { label: 'Fabián (17-18)', val: alc_f, color: '#3b82f6' },
            { label: 'Lucero (1)', val: alc_1, color: '#dc2626' },
            { label: 'Ponce (12-4)', val: alc_4, color: '#d97706' },
            { label: 'Jácome (7)', val: alc_7, color: '#059669' },
            { label: 'Castillo (63)', val: alc_63, color: '#7c3aed' },
            { label: 'Proaño (105)', val: alc_105, color: '#db2777' }
        ], maxAlc);

        var pref_1 = records.reduce(function (s, r) { return s + (r.pref_l1 || 0); }, 0);
        var pref_4 = records.reduce(function (s, r) { return s + (r.pref_l4 || 0); }, 0);
        var pref_7 = records.reduce(function (s, r) { return s + (r.pref_l7 || 0); }, 0);
        var pref_63 = records.reduce(function (s, r) { return s + (r.pref_l63 || 0); }, 0);
        var maxPref = Math.max(pref_1, pref_4, pref_7, pref_63) || 1;
        createBars('adm-scores-prefecto', [
            { label: 'Chulde (1)', val: pref_1, color: '#dc2626' },
            { label: 'Romo (12-4)', val: pref_4, color: '#d97706' },
            { label: 'Poso (7)', val: pref_7, color: '#059669' },
            { label: 'Robles (63)', val: pref_63, color: '#7c3aed' }
        ], maxPref);

        var cu_1 = records.reduce(function (s, r) { return s + (r.cu_l1 || 0); }, 0);
        var cu_4 = records.reduce(function (s, r) { return s + (r.cu_l4 || 0); }, 0);
        var cu_7 = records.reduce(function (s, r) { return s + (r.cu_l7 || 0); }, 0);
        var cu_17 = records.reduce(function (s, r) { return s + (r.cu_l1718 || 0); }, 0);
        var cu_63 = records.reduce(function (s, r) { return s + (r.cu_l63 || 0); }, 0);
        var cu_105 = records.reduce(function (s, r) { return s + (r.cu_l105 || 0); }, 0);
        var maxCu = Math.max(cu_1, cu_4, cu_7, cu_17, cu_63, cu_105) || 1;
        createBars('adm-scores-cu', [
            { label: 'Lista 1', val: cu_1, color: '#dc2626' },
            { label: 'Lista 12-4', val: cu_4, color: '#d97706' },
            { label: 'Lista 7', val: cu_7, color: '#059669' },
            { label: 'Lista 17-18', val: cu_17, color: '#3b82f6' },
            { label: 'Lista 63', val: cu_63, color: '#7c3aed' },
            { label: 'Lista 105', val: cu_105, color: '#db2777' }
        ], maxCu);

        var cr_1 = records.reduce(function (s, r) { return s + (r.cr_l1 || 0); }, 0);
        var cr_4 = records.reduce(function (s, r) { return s + (r.cr_l4 || 0); }, 0);
        var cr_7 = records.reduce(function (s, r) { return s + (r.cr_l7 || 0); }, 0);
        var cr_17 = records.reduce(function (s, r) { return s + (r.cr_l1718 || 0); }, 0);
        var cr_63 = records.reduce(function (s, r) { return s + (r.cr_l63 || 0); }, 0);
        var cr_105 = records.reduce(function (s, r) { return s + (r.cr_l105 || 0); }, 0);
        var maxCr = Math.max(cr_1, cr_4, cr_7, cr_17, cr_63, cr_105) || 1;
        createBars('adm-scores-cr', [
            { label: 'Lista 1', val: cr_1, color: '#dc2626' },
            { label: 'Lista 12-4', val: cr_4, color: '#d97706' },
            { label: 'Lista 7', val: cr_7, color: '#059669' },
            { label: 'Lista 17-18', val: cr_17, color: '#3b82f6' },
            { label: 'Lista 63', val: cr_63, color: '#7c3aed' },
            { label: 'Lista 105', val: cr_105, color: '#db2777' }
        ], maxCr);

        var jp_1 = records.reduce(function (s, r) { return s + (r.jp_l1 || 0); }, 0);
        var jp_7 = records.reduce(function (s, r) { return s + (r.jp_l7 || 0); }, 0);
        var jp_124 = records.reduce(function (s, r) { return s + (r.jp_l124 || 0); }, 0);
        var jp_17 = records.reduce(function (s, r) { return s + (r.jp_l1718 || 0); }, 0);
        var jp_63 = records.reduce(function (s, r) { return s + (r.jp_l63 || 0); }, 0);
        var jp_105 = records.reduce(function (s, r) { return s + (r.jp_l105 || 0); }, 0);
        var maxJp = Math.max(jp_1, jp_7, jp_124, jp_17, jp_63, jp_105) || 1;
        createBars('adm-scores-jp', [
            { label: 'Lista 1', val: jp_1, color: '#dc2626' },
            { label: 'Lista 7', val: jp_7, color: '#059669' },
            { label: 'Lista 12 - 4', val: jp_124, color: '#d97706' },
            { label: 'Lista 17 - 18', val: jp_17, color: '#3b82f6' },
            { label: 'Lista 63', val: jp_63, color: '#7c3aed' },
            { label: 'Lista 105', val: jp_105, color: '#db2777' }
        ], maxJp);
    }

    function renderAdminDashboardTable() {
        var tbody = document.getElementById('admin-votos-tbody');
        if (!tbody) return;
        if (adminVotosFiltered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="15" style="text-align:center; color:var(--text-muted); padding:30px;">No hay datos para mostrar</td></tr>';
            return;
        }

        var totalPages = Math.ceil(adminVotosFiltered.length / PAGE_SIZE);
        if (adminVotosPage > totalPages) adminVotosPage = totalPages;
        if (adminVotosPage < 1) adminVotosPage = 1;

        var start = (adminVotosPage - 1) * PAGE_SIZE;
        var pageData = adminVotosFiltered.slice(start, start + PAGE_SIZE);

        tbody.innerHTML = '';
        var tab = _admTableCurrentTab;

        pageData.forEach(function (rec, idx) {
            var d = new Date(rec.created_at);
            var timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            var gen = rec.genero === 'Masculino' ? '(M)' : (rec.genero === 'Femenino' ? '(F)' : '');
            var est = rec.establecimiento ? '<br><span style="font-size:0.75rem; color:var(--text-muted);">' + rec.establecimiento + '</span>' : '';
            var userStr = rec.usuarios && rec.usuarios.username ? rec.usuarios.username : '—';

            var mesaCell = '<td><div style="font-weight:700;">Mesa ' + rec.junta_numero + ' ' + gen + '</div>' + est + '</td>';
            var timeCell = '<td>' + (rec.total_sufragantes || 0) + '</td><td>' + timeStr + '</td>';
            var mapLink = rec.latitud && rec.longitud ? '<a href="https://www.google.com/maps?q=' + rec.latitud + ',' + rec.longitud + '" target="_blank" style="color:var(--text); font-size:0.78rem; font-weight:600; text-decoration:underline;" title="Ver en Mapa">Mapa</a>' : '—';

            var recB64 = btoa(encodeURIComponent(JSON.stringify(rec)));
            var impBtn = '<button class="btn btn-danger btn-small" onclick="window._generateImpugnacion(\'' + recB64 + '\')" style="padding:4px 8px; font-size:0.74rem; margin-left:4px;" title="Generar Impugnación">Impugnar</button>';
            var actaBtn = rec.evidencia_url ? '<button class="btn btn-secondary btn-small" onclick="window._openModal(\'' + rec.evidencia_url + '\')" style="padding:4px 8px; font-size:0.75rem;">Ver</button>' + impBtn : impBtn;

            var dataCells = '';
            if (tab === 'alcalde') {
                dataCells =
                    '<td style="color:#3b82f6; font-weight:800;">' + (rec.cantidad_votos || 0) + '</td>' +
                    '<td>' + (rec.alc_l1 || 0) + '</td>' +
                    '<td>' + (rec.alc_l4 || 0) + '</td>' +
                    '<td>' + (rec.alc_l7 || 0) + '</td>' +
                    '<td>' + (rec.alc_l63 || 0) + '</td>' +
                    '<td>' + (rec.alc_l105 || 0) + '</td>' +
                    '<td style="color:var(--text-muted);">' + (rec.votos_blancos || 0) + '</td>' +
                    '<td style="color:var(--danger);">' + (rec.votos_nulos || 0) + '</td>';
            } else if (tab === 'prefecto') {
                dataCells =
                    '<td>' + (rec.pref_l1 || 0) + '</td>' +
                    '<td>' + (rec.pref_l4 || 0) + '</td>' +
                    '<td>' + (rec.pref_l7 || 0) + '</td>' +
                    '<td>' + (rec.pref_l63 || 0) + '</td>' +
                    '<td style="color:var(--text-muted);">' + (rec.pref_blancos || 0) + '</td>' +
                    '<td style="color:var(--danger);">' + (rec.pref_nulos || 0) + '</td>';
            } else if (tab === 'cu') {
                dataCells =
                    '<td>' + (rec.cu_l1 || 0) + '</td>' +
                    '<td>' + (rec.cu_l4 || 0) + '</td>' +
                    '<td>' + (rec.cu_l7 || 0) + '</td>' +
                    '<td style="color:#3b82f6; font-weight:800;">' + (rec.cu_l1718 || 0) + '</td>' +
                    '<td>' + (rec.cu_l63 || 0) + '</td>' +
                    '<td>' + (rec.cu_l105 || 0) + '</td>' +
                    '<td style="color:var(--text-muted);">' + (rec.cu_blancos || 0) + '</td>' +
                    '<td style="color:var(--danger);">' + (rec.cu_nulos || 0) + '</td>';
            } else if (tab === 'cr') {
                dataCells =
                    '<td>' + (rec.cr_l1 || 0) + '</td>' +
                    '<td>' + (rec.cr_l4 || 0) + '</td>' +
                    '<td>' + (rec.cr_l7 || 0) + '</td>' +
                    '<td style="color:#3b82f6; font-weight:800;">' + (rec.cr_l1718 || 0) + '</td>' +
                    '<td>' + (rec.cr_l63 || 0) + '</td>' +
                    '<td>' + (rec.cr_l105 || 0) + '</td>' +
                    '<td style="color:var(--text-muted);">' + (rec.cr_blancos || 0) + '</td>' +
                    '<td style="color:var(--danger);">' + (rec.cr_nulos || 0) + '</td>';
            } else if (tab === 'jp') {
                dataCells =
                    '<td>' + (rec.jp_l1 || 0) + '</td>' +
                    '<td>' + (rec.jp_l7 || 0) + '</td>' +
                    '<td>' + (rec.jp_l124 || 0) + '</td>' +
                    '<td style="color:#3b82f6; font-weight:800;">' + (rec.jp_l1718 || 0) + '</td>' +
                    '<td>' + (rec.jp_l63 || 0) + '</td>' +
                    '<td>' + (rec.jp_l105 || 0) + '</td>' +
                    '<td style="color:var(--text-muted);">' + (rec.jp_blancos || 0) + '</td>' +
                    '<td style="color:var(--danger);">' + (rec.jp_nulos || 0) + '</td>';
            }

            var tr = document.createElement('tr');
            tr.className = 'animate-row';
            tr.style.animationDelay = (idx * 50) + 'ms';
            tr.innerHTML = mesaCell + dataCells + timeCell +
                '<td style="text-align:center;">' + mapLink + '</td>' +
                '<td>' + actaBtn + '</td>' +
                '<td>' + userStr + '</td>';
            tbody.appendChild(tr);
        });

        updatePagination('admin-votos', adminVotosPage, totalPages);
    }

    // Listener de búsqueda admin (vinculado directamente)
    var adminSearch = document.getElementById('admin-search-votos');
    if (adminSearch) {
        adminSearch.addEventListener('input', function () {
            var term = this.value.toLowerCase();
            adminVotosFiltered = adminVotosData.filter(function (r) {
                var uName = (r.usuarios && r.usuarios.username) ? r.usuarios.username : '';
                var text = ('Mesa ' + r.junta_numero + ' ' + (r.genero || '') + ' ' + (r.establecimiento || '') + ' ' + (r.observaciones || '') + ' ' + uName).toLowerCase();
                return text.includes(term);
            });
            adminVotosPage = 1;
            renderAdminDashboardTable();
        });
    }

    window._clearFilter = function () {
        globalAdminFilter = null;
        _lastVotosSig = null;
        document.getElementById('btn-clear-filter').style.display = 'none';
        renderAdminDashboard();
    };

    window._setFilter = function (est) {
        globalAdminFilter = est;
        _lastVotosSig = null;
        document.getElementById('btn-clear-filter').style.display = 'inline-block';
        renderAdminDashboard();
    };

    async function fetchAdminData(silent) {
        var usersTbody = document.getElementById('users-tbody');
        if (!silent && usersTbody) usersTbody.innerHTML = getSkeletonTableRows(3);

        try {
            var [votosRes, usersRes, asistRes, alertasRes] = await Promise.all([
                supabase.from('votos').select('*, usuarios(username)').order('created_at', { ascending: false }),
                supabase.from('usuarios').select('*').order('created_at', { ascending: false }),
                supabase.from('asistencias').select('*, usuarios(username)').order('created_at', { ascending: false }),
                supabase.from('alertas').select('*, usuarios(username)').eq('resuelta', false).order('created_at', { ascending: false })
            ]);
            var newVotos = (!votosRes.error && votosRes.data) ? votosRes.data : [];
            var newUsers = (!usersRes.error && usersRes.data) ? usersRes.data : [];
            var newAsist = (asistRes && asistRes.data) ? asistRes.data : [];
            var newAlertas = (alertasRes && alertasRes.data) ? alertasRes.data : [];

            var vSig = computeVotosSig(newVotos) + '|f:' + (globalAdminFilter || '');
            var uSig = computeUsersSig(newUsers);
            var aSig = computeAsistSig(newAsist);
            var alSig = computeAlertasSig(newAlertas);

            var votosChanged = vSig !== _lastVotosSig;
            var usersChanged = uSig !== _lastUsersSig;
            var asistChanged = aSig !== _lastAsistSig;
            var alertasChanged = alSig !== _lastAlertasSig;

            if (!votosRes.error) checkNewVotesAndNotify(newVotos);
            checkNewAsistenciasAndNotify(newAsist);
            checkNewAlertsAndNotify(newAlertas);

            if (silent && !votosChanged && !usersChanged && !asistChanged && !alertasChanged) {
                return;
            }

            _lastVotosSig = vSig;
            _lastUsersSig = uSig;
            _lastAsistSig = aSig;
            _lastAlertasSig = alSig;
            window._latestAsistencias = newAsist;

            // Stats & Charts
            if (!votosRes.error && (votosChanged || !silent)) {
                var dataToRender = newVotos;
                if (globalAdminFilter) {
                    dataToRender = dataToRender.filter(function (r) { return r.establecimiento === globalAdminFilter; });
                }

                var totalVotos = dataToRender.reduce(function (s, r) { return s + r.cantidad_votos; }, 0);
                document.getElementById('admin-total-votos').textContent = totalVotos.toLocaleString();
                document.getElementById('admin-total-mesas').textContent = dataToRender.length;

                var totalBlancos = dataToRender.reduce(function (s, r) { return s + (r.votos_blancos || 0); }, 0);
                var totalNulos = dataToRender.reduce(function (s, r) { return s + (r.votos_nulos || 0); }, 0);
                var pendientes = Math.max(0, TOTAL_JUNTAS - dataToRender.length);

                document.getElementById('admin-total-blancos').textContent = totalBlancos.toLocaleString();
                document.getElementById('admin-total-nulos').textContent = totalNulos.toLocaleString();
                document.getElementById('admin-pendientes').textContent = pendientes;

                // Progress
                var progressPercent = Math.min(100, Math.round((dataToRender.length / TOTAL_JUNTAS) * 100));
                var pText = document.getElementById('admin-progress-text');
                var pFill = document.getElementById('admin-progress-fill');
                if (pText && pFill) {
                    pText.textContent = dataToRender.length + '/' + TOTAL_JUNTAS + ' (' + progressPercent + '%)';
                    pFill.style.width = progressPercent + '%';
                }

                // Table setup
                adminVotosData = newVotos;
                var searchTerm = document.getElementById('admin-search-votos') ? document.getElementById('admin-search-votos').value.toLowerCase() : '';
                if (searchTerm) {
                    adminVotosFiltered = adminVotosData.filter(function (r) {
                        var uName = (r.usuarios && r.usuarios.username) ? r.usuarios.username : '';
                        var text = ('Mesa ' + r.junta_numero + ' ' + (r.genero || '') + ' ' + (r.establecimiento || '') + ' ' + (r.observaciones || '') + ' ' + uName).toLowerCase();
                        return text.includes(searchTerm);
                    });
                } else {
                    adminVotosFiltered = adminVotosData.slice();
                }

                renderAdminScoreboard(dataToRender);
                renderAdminDashboardTable();

                var chartData = dataToRender.slice().sort(function (a, b) { return a.junta_numero - b.junta_numero; });
                renderAdminChart(chartData);
                renderDistChart(dataToRender);
                renderTrendChart(newVotos);

                // El ranking siempre usa todos los datos para no desaparecer
                renderRanking(newVotos);
                updateTicker(newVotos);
            }

            if (alertasChanged || !silent) {
                renderAlertasUI(newAlertas);
            }

            if (votosChanged || asistChanged || alertasChanged || !silent) {
                renderMap('map-admin', newVotos, window._activeAlerts || [], window._latestAsistencias || [], !!silent);
            }

            if (!usersRes.error && (usersChanged || !silent)) {
                document.getElementById('admin-total-usuarios').textContent = newUsers.length;
                usersData = newUsers;

                var searchTermU = document.getElementById('admin-search-users') ? document.getElementById('admin-search-users').value.toLowerCase() : '';
                if (searchTermU) {
                    usersFiltered = usersData.filter(function (u) {
                        var text = (u.username + ' ' + u.role).toLowerCase();
                        return text.includes(searchTermU);
                    });
                } else {
                    usersFiltered = usersData.slice();
                }

                if (!silent) usersPage = 1;
                renderUsersTable();
            }
        } catch (e) {
            console.error('Error cargando admin dashboard:', e);
        }
    }

    async function renderAdminDashboard() {
        await fetchAdminData();
    }

    function renderAdminChart(records) {
        var canvas = document.getElementById('chart-votos');
        var emptyMsg = document.getElementById('chart-empty');

        if (records.length === 0) {
            if (canvas) canvas.style.display = 'none';
            if (emptyMsg) emptyMsg.style.display = 'block';
            return;
        }

        if (canvas) canvas.style.display = 'block';
        if (emptyMsg) emptyMsg.style.display = 'none';

        var labels = records.map(function (r) {
            return r.establecimiento ? r.establecimiento + ' (M' + r.junta_numero + ')' : 'Mesa ' + r.junta_numero;
        });
        var data = records.map(function (r) { return r.cantidad_votos; });

        if (adminChart) adminChart.destroy();

        if (canvas) {
            var ctx = canvas.getContext('2d');
            var gradient = ctx.createLinearGradient(0, 0, 0, 400);
            gradient.addColorStop(0, 'rgba(59, 130, 246, 0.9)'); // blue
            gradient.addColorStop(1, 'rgba(14, 165, 233, 0.4)'); // cyan fade

            adminChart = new Chart(canvas, {
                type: 'bar',
                data: {
                    labels: labels,
                    datasets: [{
                        label: 'Votos',
                        data: data,
                        backgroundColor: gradient,
                        borderColor: 'rgba(37, 99, 235, 1)',
                        borderWidth: 1,
                        borderRadius: 6,
                        borderSkipped: false
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: false },
                        tooltip: {
                            callbacks: {
                                label: function (ctx) { return ' ' + ctx.parsed.y + ' votos'; }
                            }
                        }
                    },
                    scales: {
                        y: {
                            beginAtZero: true,
                            ticks: { precision: 0 },
                            grid: { color: 'rgba(0,0,0,0.05)' }
                        },
                        x: {
                            grid: { display: false }
                        }
                    }
                }
            });
        }
    }

    function renderUsersTable() {
        var tbody = document.getElementById('users-tbody');
        if (!tbody) return;
        tbody.innerHTML = '';

        if (usersFiltered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="3" style="text-align:center; color:var(--text-muted); padding:20px; font-style:italic;">No hay usuarios.</td></tr>';
            updatePagination('users', 1, 1);
            return;
        }

        var totalPages = Math.ceil(usersFiltered.length / PAGE_SIZE);
        if (usersPage > totalPages) usersPage = totalPages;
        if (usersPage < 1) usersPage = 1;

        var start = (usersPage - 1) * PAGE_SIZE;
        var end = start + PAGE_SIZE;
        var pageData = usersFiltered.slice(start, end);

        pageData.forEach(function (u, idx) {
            var roleLabels = { admin: 'Admin', mesa: 'Mesa Receptora', base: 'Equipo Base' };
            var tr = document.createElement('tr');
            tr.className = 'animate-row';
            tr.style.animationDelay = (idx * 50) + 'ms';
            var deleteBtn = u.role !== 'admin'
                ? '<button class="btn-delete" onclick="window._deleteUser(\'' + u.id + '\', \'' + u.username + '\')">Eliminar</button>'
                : '<span style="color:var(--text-muted); font-size:0.8rem;">—</span>';

            tr.innerHTML =
                '<td><strong>' + u.username + '</strong></td>' +
                '<td><span class="role-badge ' + u.role + '">' + (roleLabels[u.role] || u.role) + '</span></td>' +
                '<td>' + deleteBtn + '</td>';
            tbody.appendChild(tr);
        });

        updatePagination('users', usersPage, totalPages);
    }

    function renderDistChart(data) {
        var canvas = document.getElementById('chart-distribucion');
        if (!canvas) return;
        if (distChart) distChart.destroy();

        // Alcalde totales por candidato
        var totalFabian = data.reduce(function (s, r) { return s + (r.cantidad_votos || 0); }, 0);
        var totalL1 = data.reduce(function (s, r) { return s + (r.alc_l1 || 0); }, 0);
        var totalL4 = data.reduce(function (s, r) { return s + (r.alc_l4 || 0); }, 0);
        var totalL7 = data.reduce(function (s, r) { return s + (r.alc_l7 || 0); }, 0);
        var totalL63 = data.reduce(function (s, r) { return s + (r.alc_l63 || 0); }, 0);
        var totalL105 = data.reduce(function (s, r) { return s + (r.alc_l105 || 0); }, 0);
        var totalBlancos = data.reduce(function (s, r) { return s + (r.votos_blancos || 0); }, 0);
        var totalNulos = data.reduce(function (s, r) { return s + (r.votos_nulos || 0); }, 0);

        var ctx = canvas.getContext('2d');
        distChart = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: [
                    'Fabián Robles (L17-18)',
                    'Raúl Lucero (L1)',
                    'Andrés Ponce (L12-4)',
                    'Gabriel Jácome (L7)',
                    'Rubén Castillo (L63)',
                    'Javier Proaño (L105)',
                    'Blancos', 'Nulos'
                ],
                datasets: [{
                    data: [totalFabian, totalL1, totalL4, totalL7, totalL63, totalL105, totalBlancos, totalNulos],
                    backgroundColor: [
                        'rgba(59, 130, 246, 0.9)',
                        'rgba(239, 68, 68, 0.85)',
                        'rgba(245, 158, 11, 0.85)',
                        'rgba(16, 185, 129, 0.85)',
                        'rgba(139, 92, 246, 0.85)',
                        'rgba(236, 72, 153, 0.85)',
                        'rgba(200, 200, 200, 0.7)',
                        'rgba(107, 114, 128, 0.7)'
                    ],
                    borderWidth: 0
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'right', labels: { color: document.body.classList.contains('dark-mode') ? '#e4e4e7' : '#3f3f46', font: { size: 10 } } }
                }
            }
        });
    }

    // Top 5 Ranking
    function renderRanking(records) {
        var rankingList = document.getElementById('ranking-list');
        if (!rankingList) return;

        // agrupar por establecimiento
        var groups = {};
        records.forEach(function (r) {
            var est = r.establecimiento || 'Desconocido';
            if (!groups[est]) groups[est] = 0;
            groups[est] += r.cantidad_votos;
        });

        var arr = Object.keys(groups).map(function (k) { return { nombre: k, votos: groups[k] }; });
        arr.sort(function (a, b) { return b.votos - a.votos; });
        var top5 = arr.slice(0, 5);

        rankingList.innerHTML = '';
        if (top5.length === 0) {
            rankingList.innerHTML = '<p style="text-align:center;color:var(--text-muted);padding:20px;">Sin datos</p>';
            return;
        }

        var medals = ['🥇', '🥈', '🥉'];
        top5.forEach(function (item, i) {
            var icon = i < 3 ? medals[i] : '🏅';
            var highlight = globalAdminFilter === item.nombre ? 'background: var(--surface-border); border-color: var(--primary);' : '';
            var html = '<div class="ranking-item animate-row" style="cursor:pointer; ' + highlight + ' animation-delay:' + (i * 100) + 'ms" onclick="window._setFilter(\'' + item.nombre + '\')">' +
                '<div class="ranking-info">' +
                '<strong>' + icon + ' ' + item.nombre + '</strong>' +
                '</div>' +
                '<div class="ranking-votos">' + item.votos + '</div>' +
                '</div>';
            rankingList.innerHTML += html;
        });
    }



    // Setup Admin Search Listener
    var adminSearchInput = document.getElementById('admin-search-users');
    if (adminSearchInput) {
        adminSearchInput.addEventListener('input', function () {
            var term = this.value.toLowerCase();
            usersFiltered = usersData.filter(function (u) {
                var text = (u.username + ' ' + u.role).toLowerCase();
                return text.includes(term);
            });
            usersPage = 1;
            renderUsersTable();
        });
    }

    window._exportUsersExcel = async function () {
        if (typeof ExcelJS === 'undefined' || typeof saveAs === 'undefined') {
            showToast('Librerías Excel no cargadas', 'error'); return;
        }
        if (usersFiltered.length === 0) return showToast('No hay usuarios', 'error');
        try {
            var wb = new ExcelJS.Workbook();
            var ws = wb.addWorksheet('Usuarios');
            ws.columns = [
                { header: 'Usuario', key: 'usr', width: 20 },
                { header: 'Rol', key: 'rol', width: 20 },
                { header: 'Fecha Creación', key: 'fecha', width: 20 }
            ];
            ws.getRow(1).font = { bold: true };
            usersFiltered.forEach(function (u) {
                ws.addRow({ usr: u.username, rol: u.role, fecha: new Date(u.created_at).toLocaleString() });
            });
            var buffer = await wb.xlsx.writeBuffer();
            var blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            saveAs(blob, 'Usuarios_CNE.xlsx');
        } catch (e) {
            showToast('Error Excel: ' + e.message, 'error');
        }
    };

    async function deleteUser(userId, username) {
        if (!confirm('¿Estás seguro de que quieres eliminar al usuario "' + username + '"?')) return;

        try {
            var res = await supabase.from('usuarios').delete().eq('id', userId);
            if (res.error) throw res.error;
            showToast('Usuario "' + username + '" eliminado');
            notifyLiveUpdate('usuarios');
            _lastUsersSig = null;
            fetchAdminData(true); // Refresh
        } catch (e) {
            showToast('Error al eliminar: ' + e.message, 'error');
        }
    }

    window._deleteUser = deleteUser;
    window._reloadUsers = function () { _lastUsersSig = null; fetchAdminData(false); };

    window._clearData = async function () {
        if (!confirm('¿Estás seguro de que quieres eliminar TODOS los datos (votos, actas, alertas, chat)? Los usuarios NO se borrarán. Esta acción no se puede deshacer.')) return;

        try {
            await supabase.from('mensajes').delete().neq('id', '00000000-0000-0000-0000-000000000000');
            await supabase.from('alertas').delete().neq('id', '00000000-0000-0000-0000-000000000000');
            await supabase.from('asistencias').delete().neq('id', '00000000-0000-0000-0000-000000000000');
            var res = await supabase.from('votos').delete().neq('id', '00000000-0000-0000-0000-000000000000');

            if (res.error) throw res.error;

            _lastVotosSig = null; _lastAsistSig = null; _lastAlertasSig = null;
            _knownVoteIds = {}; _knownAlertIds = {}; _knownAsistIds = {}; _knownChatIds = {};
            notifyLiveUpdate('all');
            showToast('Datos limpiados correctamente', 'success');

            // Recargar datos
            fetchAdminData(false);
        } catch (e) {
            showToast('Error al limpiar datos: ' + e.message, 'error');
            console.error(e);
        }
    };

    // ================================================
    // EXPORTAR A CSV
    // ================================================
    function exportToCSV(filename, rows) {
        var processRow = function (row) {
            var finalVal = '';
            for (var j = 0; j < row.length; j++) {
                var innerValue = row[j] === null ? '' : row[j].toString();
                if (row[j] instanceof Date) {
                    innerValue = row[j].toLocaleString();
                }
                var result = innerValue.replace(/"/g, '""');
                if (result.search(/("|,|\n)/g) >= 0)
                    result = '"' + result + '"';
                if (j > 0)
                    finalVal += ',';
                finalVal += result;
            }
            return finalVal + '\n';
        };

        var csvFile = '';
        for (var i = 0; i < rows.length; i++) {
            csvFile += processRow(rows[i]);
        }

        var blob = new Blob([csvFile], { type: 'text/csv;charset=utf-8;' });
        var link = document.createElement("a");
        if (link.download !== undefined) { // feature detection
            var url = URL.createObjectURL(blob);
            link.setAttribute("href", url);
            link.setAttribute("download", filename);
            link.style.visibility = 'hidden';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }
    }

    // ================================================
    // REPORTE PDF — Generado con jsPDF
    // ================================================
    window._exportPDF = async function () {
        if (typeof window.jspdf === 'undefined' && typeof jsPDF === 'undefined') {
            showToast('Librería jsPDF no cargada. Recarga la página.', 'error');
            return;
        }

        var btn = document.getElementById('btn-export-pdf');
        btn.disabled = true;
        btn.textContent = 'Generando...';

        try {
            // Obtener datos frescos
            var res = await supabase.from('votos').select('*, usuarios(username)').order('created_at', { ascending: false });
            if (res.error) throw res.error;
            var data = res.data || [];

            var JsPDF = window.jspdf ? window.jspdf.jsPDF : jsPDF;
            var doc = new JsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
            var pageW = 210;
            var margin = 14;
            var y = 0;

            // ── ENCABEZADO ──────────────────────────────────────────────
            doc.setFillColor(15, 23, 42);
            doc.rect(0, 0, pageW, 38, 'F');

            doc.setFillColor(37, 99, 235);
            doc.rect(0, 36, pageW, 3, 'F');

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(18);
            doc.setTextColor(96, 165, 250);
            doc.text('INFORME EJECUTIVO DE ESCRUTINIO', pageW / 2, 14, { align: 'center' });

            doc.setFontSize(10);
            doc.setTextColor(148, 163, 184);
            doc.text('Campaña Fabián Robles  •  Lista 17-18', pageW / 2, 22, { align: 'center' });

            doc.setFontSize(8);
            doc.setTextColor(100, 116, 139);
            var now = new Date().toLocaleString('es-EC', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
            doc.text('Generado: ' + now, pageW / 2, 30, { align: 'center' });

            y = 48;

            // ── KPIs ────────────────────────────────────────────────────
            var totalFabian = data.reduce(function (s, r) { return s + (r.cantidad_votos || 0); }, 0);
            var totalBlancos = data.reduce(function (s, r) { return s + (r.votos_blancos || 0); }, 0);
            var totalNulos = data.reduce(function (s, r) { return s + (r.votos_nulos || 0); }, 0);
            var mesasRep = data.length;
            var pct = TOTAL_JUNTAS > 0 ? Math.round((mesasRep / TOTAL_JUNTAS) * 100) : 0;

            var kpis = [
                { label: 'Votos Fabián', value: totalFabian.toLocaleString(), color: [37, 99, 235] },
                { label: 'Mesas Reportadas', value: mesasRep + '/' + TOTAL_JUNTAS + ' (' + pct + '%)', color: [5, 150, 105] },
                { label: 'Votos Blancos', value: totalBlancos.toLocaleString(), color: [107, 114, 128] },
                { label: 'Votos Nulos', value: totalNulos.toLocaleString(), color: [220, 38, 38] },
            ];

            var kpiW = (pageW - margin * 2 - 9) / 4;
            kpis.forEach(function (k, i) {
                var x = margin + i * (kpiW + 3);
                doc.setFillColor(248, 250, 252);
                doc.setDrawColor(k.color[0], k.color[1], k.color[2]);
                doc.setLineWidth(0.5);
                doc.roundedRect(x, y, kpiW, 20, 2, 2, 'FD');

                doc.setFontSize(14);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(k.color[0], k.color[1], k.color[2]);
                doc.text(k.value, x + kpiW / 2, y + 10, { align: 'center' });

                doc.setFontSize(7);
                doc.setFont('helvetica', 'normal');
                doc.setTextColor(100, 116, 139);
                doc.text(k.label.toUpperCase(), x + kpiW / 2, y + 16, { align: 'center' });
            });

            y += 28;

            // ── ALCALDE — MARCADOR ──────────────────────────────────────
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(10);
            doc.setTextColor(30, 58, 138);
            doc.text('🏛  RESULTADOS ALCALDE', margin, y);
            doc.setDrawColor(37, 99, 235);
            doc.setLineWidth(0.4);
            doc.line(margin, y + 2, pageW - margin, y + 2);
            y += 7;

            var alcalde = [
                { label: 'Fabián Robles', sub: 'Lista 17-18', key: 'cantidad_votos', color: [37, 99, 235] },
                { label: 'Raúl Lucero', sub: 'Lista 1', key: 'alc_l1', color: [220, 38, 38] },
                { label: 'Andrés Ponce', sub: 'Lista 12-4', key: 'alc_l4', color: [217, 119, 6] },
                { label: 'Gabriel Jácome', sub: 'Lista 7', key: 'alc_l7', color: [5, 150, 105] },
                { label: 'Rubén Castillo', sub: 'Lista 63', key: 'alc_l63', color: [124, 58, 237] },
                { label: 'Javier Proaño', sub: 'Lista 105', key: 'alc_l105', color: [219, 39, 119] },
            ];

            var alcTotals = alcalde.map(function (c) { return data.reduce(function (s, r) { return s + (r[c.key] || 0); }, 0); });
            var alcMax = Math.max.apply(null, alcTotals) || 1;
            var barMaxW = pageW - margin * 2 - 50;

            alcalde.forEach(function (c, i) {
                var val = alcTotals[i];
                var barW = (val / alcMax) * barMaxW;
                var pctAlc = alcMax > 0 ? Math.round((val / alcTotals[0]) * 100) : 0; // vs Fabián

                // Barra fondo
                doc.setFillColor(241, 245, 249);
                doc.roundedRect(margin + 48, y, barMaxW, 6, 1, 1, 'F');
                // Barra valor
                if (barW > 0) {
                    doc.setFillColor(c.color[0], c.color[1], c.color[2]);
                    doc.roundedRect(margin + 48, y, barW, 6, 1, 1, 'F');
                }
                // Nombre
                doc.setFont('helvetica', i === 0 ? 'bold' : 'normal');
                doc.setFontSize(8);
                doc.setTextColor(30, 41, 59);
                doc.text(c.label + ' (' + c.sub + ')', margin, y + 4.5);
                // Número
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(c.color[0], c.color[1], c.color[2]);
                doc.text(val.toLocaleString(), pageW - margin, y + 4.5, { align: 'right' });

                y += 9;
            });

            // Blancos/Nulos alcalde
            var alcBla = data.reduce(function (s, r) { return s + (r.votos_blancos || 0); }, 0);
            var alcNul = data.reduce(function (s, r) { return s + (r.votos_nulos || 0); }, 0);
            doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(107, 114, 128);
            doc.text('Blancos: ' + alcBla + '   Nulos: ' + alcNul, margin, y + 2);
            y += 10;

            // ── PREFECTO ────────────────────────────────────────────────
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(10);
            doc.setTextColor(109, 40, 217);
            doc.text('RESULTADOS PREFECTO', margin, y);
            doc.setDrawColor(124, 58, 237);
            doc.setLineWidth(0.4);
            doc.line(margin, y + 2, pageW - margin, y + 2);
            y += 7;

            var prefecto = [
                { label: 'Segundo Chulde', sub: 'Lista 1', key: 'pref_l1', color: [220, 38, 38] },
                { label: 'Edison Romo', sub: 'Lista 12-4', key: 'pref_l4', color: [217, 119, 6] },
                { label: 'Lucia Poso', sub: 'Lista 7', key: 'pref_l7', color: [5, 150, 105] },
                { label: 'Julio Robles', sub: 'Lista 63', key: 'pref_l63', color: [124, 58, 237] },
            ];
            var prefTotals = prefecto.map(function (c) { return data.reduce(function (s, r) { return s + (r[c.key] || 0); }, 0); });
            var prefMax = Math.max.apply(null, prefTotals) || 1;

            prefecto.forEach(function (c, i) {
                var val = prefTotals[i];
                var barW2 = (val / prefMax) * barMaxW;
                doc.setFillColor(241, 245, 249);
                doc.roundedRect(margin + 48, y, barMaxW, 6, 1, 1, 'F');
                if (barW2 > 0) { doc.setFillColor(c.color[0], c.color[1], c.color[2]); doc.roundedRect(margin + 48, y, barW2, 6, 1, 1, 'F'); }
                doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(30, 41, 59);
                doc.text(c.label + ' (' + c.sub + ')', margin, y + 4.5);
                doc.setFont('helvetica', 'bold'); doc.setTextColor(c.color[0], c.color[1], c.color[2]);
                doc.text(val.toLocaleString(), pageW - margin, y + 4.5, { align: 'right' });
                y += 8.5;
            });
            var prefBla = data.reduce(function (s, r) { return s + (r.pref_blancos || 0); }, 0);
            var prefNul = data.reduce(function (s, r) { return s + (r.pref_nulos || 0); }, 0);
            doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(107, 114, 128);
            doc.text('Blancos: ' + prefBla + '   Nulos: ' + prefNul, margin, y + 2);
            y += 10;

            // ── JUNTA PARROQUIAL ────────────────────────────────────────
            if (y > 220) { doc.addPage(); y = 20; }
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(10);
            doc.setTextColor(30, 41, 59);
            doc.text('RESULTADOS JUNTA PARROQUIAL', margin, y);
            doc.setDrawColor(71, 85, 105);
            doc.setLineWidth(0.4);
            doc.line(margin, y + 2, pageW - margin, y + 2);
            y += 7;

            var juntaParrPdf = [
                { label: 'Lista 1', key: 'jp_l1', color: [220, 38, 38] },
                { label: 'Lista 7', key: 'jp_l7', color: [5, 150, 105] },
                { label: 'Lista 12 - 4', key: 'jp_l124', color: [217, 119, 6] },
                { label: 'Lista 17 - 18', key: 'jp_l1718', color: [37, 99, 235] },
                { label: 'Lista 63', key: 'jp_l63', color: [124, 58, 237] },
                { label: 'Lista 105', key: 'jp_l105', color: [219, 39, 119] },
            ];
            var jpTotals = juntaParrPdf.map(function (c) { return data.reduce(function (s, r) { return s + (r[c.key] || 0); }, 0); });
            var jpMax = Math.max.apply(null, jpTotals) || 1;

            juntaParrPdf.forEach(function (c, i) {
                var val = jpTotals[i];
                var barW3 = (val / jpMax) * barMaxW;
                doc.setFillColor(241, 245, 249);
                doc.roundedRect(margin + 48, y, barMaxW, 6, 1, 1, 'F');
                if (barW3 > 0) { doc.setFillColor(c.color[0], c.color[1], c.color[2]); doc.roundedRect(margin + 48, y, barW3, 6, 1, 1, 'F'); }
                doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(30, 41, 59);
                doc.text(c.label, margin, y + 4.5);
                doc.setFont('helvetica', 'bold'); doc.setTextColor(c.color[0], c.color[1], c.color[2]);
                doc.text(val.toLocaleString(), pageW - margin, y + 4.5, { align: 'right' });
                y += 8.5;
            });
            var jpBla = data.reduce(function (s, r) { return s + (r.jp_blancos || 0); }, 0);
            var jpNul = data.reduce(function (s, r) { return s + (r.jp_nulos || 0); }, 0);
            doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(107, 114, 128);
            doc.text('Blancos: ' + jpBla + '   Nulos: ' + jpNul, margin, y + 2);
            y += 10;

            // ── TABLA MESAS ─────────────────────────────────────────────
            doc.addPage();
            y = 20;

            doc.setFillColor(15, 23, 42);
            doc.rect(0, 0, pageW, 14, 'F');
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(96, 165, 250);
            doc.text('DETALLE POR MESA RECEPTORA', pageW / 2, 9, { align: 'center' });

            // Cabecera tabla
            var cols = ['Mesa', 'Género', 'Establecimiento', 'Fabián (L17-18)', 'L1', 'L12-4', 'L7', 'L63', 'L105', 'Blancos', 'Nulos'];
            var colW = [14, 14, 58, 22, 10, 10, 10, 10, 10, 14, 12];
            var colX = [];
            var cx = margin;
            colW.forEach(function (w) { colX.push(cx); cx += w; });

            doc.setFillColor(37, 99, 235);
            doc.rect(margin, y, pageW - margin * 2, 7, 'F');
            doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5); doc.setTextColor(255, 255, 255);
            cols.forEach(function (h, i) { doc.text(h, colX[i] + 1, y + 4.5); });
            y += 7;

            // Filas
            data.forEach(function (r, idx) {
                if (y > 270) { doc.addPage(); y = 20; }
                if (idx % 2 === 0) { doc.setFillColor(248, 250, 252); doc.rect(margin, y, pageW - margin * 2, 6, 'F'); }
                doc.setFont('helvetica', idx === 0 ? 'bold' : 'normal'); doc.setFontSize(6.5); doc.setTextColor(30, 41, 59);

                var gen = r.genero === 'Masculino' ? 'M' : (r.genero === 'Femenino' ? 'F' : '');
                var est = (r.establecimiento || '—').substring(0, 28);
                var rowData = [
                    'Mesa ' + (r.junta_numero || ''),
                    gen,
                    est,
                    (r.cantidad_votos || 0).toString(),
                    (r.alc_l1 || 0).toString(),
                    (r.alc_l4 || 0).toString(),
                    (r.alc_l7 || 0).toString(),
                    (r.alc_l63 || 0).toString(),
                    (r.alc_l105 || 0).toString(),
                    (r.votos_blancos || 0).toString(),
                    (r.votos_nulos || 0).toString()
                ];

                rowData.forEach(function (cell, i) {
                    if (i === 3) { doc.setTextColor(37, 99, 235); doc.setFont('helvetica', 'bold'); }
                    else { doc.setTextColor(30, 41, 59); doc.setFont('helvetica', 'normal'); }
                    doc.text(cell, colX[i] + 1, y + 4);
                });

                doc.setDrawColor(226, 232, 240);
                doc.setLineWidth(0.1);
                doc.line(margin, y + 6, pageW - margin, y + 6);
                y += 6;
            });

            // ── PIE DE PÁGINA ───────────────────────────────────────────
            var totalPgs = doc.getNumberOfPages();
            for (var pg = 1; pg <= totalPgs; pg++) {
                doc.setPage(pg);
                doc.setFillColor(15, 23, 42);
                doc.rect(0, 288, pageW, 10, 'F');
                doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(100, 116, 139);
                doc.text('Campaña Fabián Robles — Sistema CNE  |  Documento confidencial de uso interno', margin, 294);
                doc.text('Pág. ' + pg + ' / ' + totalPgs, pageW - margin, 294, { align: 'right' });
            }

            doc.save('Informe_Escrutinio_' + new Date().toLocaleDateString('es-EC').replace(/\//g, '-') + '.pdf');
            showToast('Informe PDF generado exitosamente', 'success');

        } catch (err) {
            console.error('PDF error:', err);
            showToast('Error al generar PDF: ' + err.message, 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Exportar PDF';
        }
    };

    // ================================================
    // MODO OSCURO
    // ================================================
    function initDarkMode() {
        var btn = document.getElementById('btn-dark-mode');
        if (!btn) return;
        var isDark = localStorage.getItem('theme') === 'dark';
        if (isDark) document.body.classList.add('dark-mode');

        btn.addEventListener('click', function () {
            document.body.classList.toggle('dark-mode');
            if (document.body.classList.contains('dark-mode')) {
                localStorage.setItem('theme', 'dark');
            } else {
                localStorage.setItem('theme', 'light');
            }
        });
    }

    // ================================================
    // MODO TV (WAR ROOM)
    // ================================================
    window._isTVMode = false;
    var tvDistCharts = {};

    // ================================================
    // MAPA TÁCTICO (LEAFLET)
    // ================================================
    var maps = {};
    var mapMarkers = {};

    // Función para refrescar el mapa con las asistencias actualizadas
    async function refreshAttendanceMap() {
        try {
            var asistRes = await supabase.from('asistencias').select('*, usuarios(username)').order('created_at', { ascending: false });
            window._latestAsistencias = (asistRes && asistRes.data) ? asistRes.data : [];
            // Actualizar mapas que estén inicializados
            if (maps['map-admin'] && document.getElementById('map-admin')) {
                renderMap('map-admin', window._lastVotosData || [], window._activeAlerts || [], window._latestAsistencias);
            }
            if (maps['map-base'] && document.getElementById('map-base')) {
                renderMap('map-base', baseData || [], window._activeAlerts || [], window._latestAsistencias);
            }
        } catch (e) { console.error('Error refreshing attendance map:', e); }
    }
    window._refreshAttendanceMap = refreshAttendanceMap;

    // Función para refrescar el mapa con las alertas SOS actualizadas (sin recargar página)
    function refreshSOSMap() {
        try {
            if (maps['map-admin'] && document.getElementById('map-admin')) {
                renderMap('map-admin', window._lastVotosData || [], window._activeAlerts || [], window._latestAsistencias || []);
            }
            if (maps['map-base'] && document.getElementById('map-base')) {
                renderMap('map-base', baseData || [], window._activeAlerts || [], window._latestAsistencias || []);
            }
        } catch (e) { console.error('Error refreshing SOS map:', e); }
    }
    window._refreshSOSMap = refreshSOSMap;

    function renderMap(mapId, records, alerts, asistencias, preserveView) {
        if (!document.getElementById(mapId)) return;
        if (typeof L === 'undefined') return;

        records = records || [];
        window._lastVotosData = records;

        if (!maps[mapId]) {
            maps[mapId] = L.map(mapId).setView([0.5969, -77.8360], 14);
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '© OpenStreetMap'
            }).addTo(maps[mapId]);
            mapMarkers[mapId] = L.layerGroup().addTo(maps[mapId]);
            setTimeout(function () {
                if (maps[mapId]) maps[mapId].invalidateSize();
            }, 250);
        }

        var layer = mapMarkers[mapId];
        layer.clearLayers();
        var bounds = [];

        // ── Sistema anti-solapamiento: desplaza en espiral marcadores con mismas coords ──
        var coordCount = {};
        function getOffsetCoords(lat, lon) {
            var key = parseFloat(lat).toFixed(4) + ',' + parseFloat(lon).toFixed(4);
            var idx = coordCount[key] || 0;
            coordCount[key] = idx + 1;
            if (idx === 0) return [lat, lon];
            var r = 0.00012 * Math.ceil(idx / 8);
            var angle = (Math.PI / 4) * idx;
            return [lat + r * Math.sin(angle), lon + r * Math.cos(angle)];
        }

        // ── ASISTENCIAS — marcadores AZULES (inicio del día) ──
        if (asistencias && asistencias.length > 0) {
            var seenUsers = {};
            var uniqueAsist = asistencias.filter(function (a) {
                var uid = a.user_id || (a.usuarios && a.usuarios.username) || Math.random();
                if (seenUsers[uid]) return false;
                seenUsers[uid] = true;
                return true;
            });

            var groupedAsist = {};
            uniqueAsist.forEach(function (a) {
                var lat = parseFloat(a.latitud);
                var lon = parseFloat(a.longitud);
                if (isNaN(lat) || isNaN(lon)) return;
                var key = lat.toFixed(5) + ',' + lon.toFixed(5);
                if (!groupedAsist[key]) {
                    groupedAsist[key] = { lat: lat, lon: lon, establecimiento: a.establecimiento || 'Sin nombre', usuarios: [] };
                }
                var uname = (a.usuarios && a.usuarios.username) ? a.usuarios.username : 'Desconocido';
                var hora = new Date(a.created_at).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
                groupedAsist[key].usuarios.push({ username: uname, hora: hora });
            });

            Object.values(groupedAsist).forEach(function (g) {
                var coords = getOffsetCoords(g.lat, g.lon);
                var count = g.usuarios.length;
                var asistIcon = L.divIcon({
                    className: '',
                    html: '<div style="background:#2563eb;border:2px solid #ffffff;border-radius:50%;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:11px;box-shadow:0 2px 8px rgba(37,99,235,0.65);color:#fff;font-weight:700;">' + (count > 1 ? count : 'A') + '</div>',
                    iconSize: [24, 24], iconAnchor: [12, 12]
                });
                var m = L.marker(coords, { icon: asistIcon, zIndexOffset: 500 });
                var usersList = g.usuarios.map(function (u) {
                    return '<li style="padding:3px 0;border-bottom:1px solid #f1f5f9;"><strong>' + u.username + '</strong> <span style="color:#64748b;font-size:0.75rem;">(' + u.hora + ')</span></li>';
                }).join('');
                var popupHtml = '<div style="min-width:190px;font-family:Inter,sans-serif;">' +
                    '<div style="background:#1d4ed8;color:#fff;padding:7px 10px;border-radius:4px 4px 0 0;font-weight:700;font-size:0.82rem;margin:-8px -8px 8px;">Asistencia — ' + g.establecimiento + '</div>' +
                    '<div style="font-size:0.76rem;color:#64748b;margin-bottom:5px;font-weight:600;">' + count + ' persona' + (count > 1 ? 's instaladas' : ' instalada') + '</div>' +
                    '<ul style="padding:0;margin:0;list-style:none;font-size:0.8rem;">' + usersList + '</ul></div>';
                m.bindPopup(popupHtml, { maxWidth: 260 });
                layer.addLayer(m);
                bounds.push(coords);
            });
        }

        // ── VOTOS — marcadores VERDES ──
        records.forEach(function (r) {
            var lat = parseFloat(r.latitud);
            var lon = parseFloat(r.longitud);
            if (!isNaN(lat) && !isNaN(lon)) {
                var coords = getOffsetCoords(lat, lon);
                var username = (r.usuarios && r.usuarios.username) ? r.usuarios.username : 'Desconocido';
                var hora = new Date(r.created_at).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
                var m = L.circleMarker(coords, {
                    radius: 9, fillColor: '#16a34a', color: '#ffffff', weight: 2, opacity: 1, fillOpacity: 0.92
                });
                var popupHtml = '<div style="min-width:190px;font-family:Inter,sans-serif;">' +
                    '<div style="background:#15803d;color:#fff;padding:7px 10px;border-radius:4px 4px 0 0;font-weight:700;font-size:0.82rem;margin:-8px -8px 8px;">Mesa ' + (r.junta_numero || '') + (r.genero ? ' (' + r.genero.charAt(0) + ')' : '') + '</div>' +
                    '<div style="font-size:0.8rem;color:#334155;"><strong>' + (r.establecimiento || 'Sin recinto') + '</strong></div>' +
                    '<div style="font-size:0.78rem;color:#475569;margin-top:4px;"><strong>' + username + '</strong> &bull; ' + hora + '</div>' +
                    '<div style="font-size:0.84rem;color:#111827;font-weight:700;margin-top:5px;padding-top:4px;border-top:1px solid #e2e8f0;">Fabián: ' + (r.cantidad_votos || 0) + ' votos</div></div>';
                m.bindPopup(popupHtml, { maxWidth: 240 });
                layer.addLayer(m);
                bounds.push(coords);
            }
        });

        // ── SOS ALERTAS — marcadores ROJOS pulsantes ──
        if (alerts) {
            alerts.forEach(function (a) {
                var lat = parseFloat(a.latitud), lon = parseFloat(a.longitud);
                if (isNaN(lat) || isNaN(lon)) {
                    var rec = records.find(function (rx) { return rx.establecimiento === a.establecimiento && !isNaN(parseFloat(rx.latitud)); });
                    if (rec) { lat = parseFloat(rec.latitud); lon = parseFloat(rec.longitud); }
                }
                if ((isNaN(lat) || isNaN(lon)) && asistencias) {
                    var asist = asistencias.find(function (ax) { return ax.establecimiento === a.establecimiento && !isNaN(parseFloat(ax.latitud)); });
                    if (asist) { lat = parseFloat(asist.latitud); lon = parseFloat(asist.longitud); }
                }
                if (isNaN(lat) || isNaN(lon)) return;

                var coords = getOffsetCoords(lat, lon);
                var username = a.usuarios ? a.usuarios.username : '—';
                var hora = new Date(a.created_at).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
                var sosIcon = L.divIcon({
                    className: '',
                    html: '<div class="sos-map-pin"><span>!</span></div>',
                    iconSize: [32, 32], iconAnchor: [16, 16]
                });
                var m = L.marker(coords, { icon: sosIcon, zIndexOffset: 1000 });
                var popupHtml = '<div style="min-width:200px;font-family:Inter,sans-serif;">' +
                    '<div style="background:#991b1b;color:#fff;padding:7px 10px;border-radius:4px 4px 0 0;font-weight:700;font-size:0.82rem;margin:-8px -8px 8px;">ALERTA SOS</div>' +
                    '<div style="font-size:0.8rem;color:#334155;"><strong>' + (a.establecimiento || 'Sin recinto') + '</strong></div>' +
                    '<div style="background:#fef2f2;border-left:3px solid #991b1b;padding:6px 8px;border-radius:4px;margin-top:6px;font-size:0.8rem;color:#991b1b;font-weight:600;">' + (a.mensaje || 'Sin mensaje') + '</div>' +
                    (username && username !== '—' ? '<div style="font-size:0.76rem;color:#475569;margin-top:5px;"><strong>' + username + '</strong> &bull; ' + hora + '</div>' : '<div style="font-size:0.76rem;color:#475569;margin-top:5px;">' + hora + '</div>') +
                    '</div>';
                m.bindPopup(popupHtml, { maxWidth: 260 });
                layer.addLayer(m);
                bounds.push(coords);
            });
        }

        if (bounds.length > 0 && (!preserveView || !maps[mapId]._hasFitBounds)) {
            maps[mapId].fitBounds(bounds, { padding: [20, 20], maxZoom: 15 });
            maps[mapId]._hasFitBounds = true;
        }
    }


    // ================================================
    // GRÁFICO DE TENDENCIA (LÍNEAS)
    // ================================================
    var trendChart = null;
    function renderTrendChart(records) {
        var canvas = document.getElementById('chart-tendencia');
        if (!canvas) return;
        if (typeof Chart === 'undefined') return;

        if (trendChart) trendChart.destroy();

        var buckets = {};
        records.forEach(function (r) {
            var d = new Date(r.created_at);
            var coeff = 1000 * 60 * 15;
            var rounded = new Date(Math.round(d.getTime() / coeff) * coeff);
            var timeKey = rounded.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            if (!buckets[timeKey]) buckets[timeKey] = 0;
            buckets[timeKey] += r.cantidad_votos;
        });

        var labels = Object.keys(buckets).sort();
        var data = labels.map(function (k) { return buckets[k]; });

        var acum = [];
        var sum = 0;
        data.forEach(function (val) { sum += val; acum.push(sum); });

        var ctx = canvas.getContext('2d');
        var isDark = document.body.classList.contains('dark-mode');

        trendChart = new Chart(ctx, {
            type: 'line',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Votos Acumulados',
                    data: acum,
                    borderColor: '#3b82f6',
                    backgroundColor: 'rgba(59, 130, 246, 0.2)',
                    borderWidth: 3,
                    fill: true,
                    tension: 0.4,
                    pointRadius: 4,
                    pointBackgroundColor: '#fff'
                }]
            },
            options: {
                responsive: true, maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: { ticks: { color: isDark ? '#e4e4e7' : '#3f3f46' } },
                    y: { ticks: { color: isDark ? '#e4e4e7' : '#3f3f46' } }
                }
            }
        });
    }



    window._openTVMode = function () {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch(function (e) { });
        }
        document.querySelectorAll('.view').forEach(function (el) { el.classList.remove('active'); });
        document.getElementById('view-tv').style.display = 'flex';
        window._isTVMode = true;
        _lastTVVotosSig = null;
        _lastTVAlertasSig = null;
        // Iniciar reloj inmediatamente
        function updateTVClock() {
            var clock = document.getElementById('tv-clock');
            if (clock) clock.textContent = new Date().toLocaleString('es-EC', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
        }
        updateTVClock();
        if (window._tvClockInterval) clearInterval(window._tvClockInterval);
        window._tvClockInterval = setInterval(updateTVClock, 1000);
        window._refreshTV(false);
    };

    window._closeTVMode = function () {
        if (document.fullscreenElement) document.exitFullscreen();
        window._isTVMode = false;
        document.getElementById('view-tv').style.display = 'none';
        if (window._tvClockInterval) clearInterval(window._tvClockInterval);
        if (currentUser && currentUser.role) {
            navigate(currentUser.role);
        } else {
            navigate('auth');
        }
    };

    window._refreshTV = async function (silent) {
        if (!window._isTVMode) return;
        var [res, resAlertas] = await Promise.all([
            supabase.from('votos').select('*, usuarios(username)').order('created_at', { ascending: false }),
            supabase.from('alertas').select('*, usuarios(username)').eq('resuelta', false).order('created_at', { ascending: false })
        ]);
        if (res.error) return;
        var data = res.data || [];
        var alertas = (resAlertas && resAlertas.data) ? resAlertas.data : [];

        var tvVSig = computeVotosSig(data);
        var tvAlSig = computeAlertasSig(alertas);
        var votosChanged = tvVSig !== _lastTVVotosSig;
        var alertasChanged = tvAlSig !== _lastTVAlertasSig;

        checkNewVotesAndNotify(data);
        checkNewAlertsAndNotify(alertas);

        if (silent && !votosChanged && !alertasChanged) return;

        _lastTVVotosSig = tvVSig;
        _lastTVAlertasSig = tvAlSig;

        var totalVotos = data.reduce(function (s, r) { return s + r.cantidad_votos; }, 0);
        var totalBlancos = data.reduce(function (s, r) { return s + (r.votos_blancos || 0); }, 0);
        var totalNulos = data.reduce(function (s, r) { return s + (r.votos_nulos || 0); }, 0);
        var totalSospecha = data.filter(function (r) {
            if (!r.total_sufragantes || r.total_sufragantes <= 0) return false;
            var sum = r.cantidad_votos + (r.votos_blancos || 0) + (r.votos_nulos || 0);
            return sum !== r.total_sufragantes || (r.votos_nulos || 0) > r.total_sufragantes * 0.15;
        }).length;

        // KPIs en header
        document.getElementById('tv-votos-total').textContent = totalVotos.toLocaleString();

        document.getElementById('tv-mesas-total').textContent = data.length;
        var blanEl = document.getElementById('tv-blancos-total');
        var nulEl = document.getElementById('tv-nulos-total');
        var sosEl = document.getElementById('tv-sospecha-total');
        if (blanEl) blanEl.textContent = totalBlancos.toLocaleString();
        if (nulEl) nulEl.textContent = totalNulos.toLocaleString();
        if (sosEl) sosEl.textContent = totalSospecha;

        var progressPercent = Math.min(100, Math.round((data.length / TOTAL_JUNTAS) * 100));
        document.getElementById('tv-progress-fill').style.width = progressPercent + '%';
        document.getElementById('tv-progress-text').textContent = progressPercent + '%';

        // Ticker update on TV Mode
        updateTicker(data);
        var tTV = document.getElementById('tv-ticker-content');
        if (tTV) {
            var tickerHTML = '';
            var recent = data.slice(0, 15);
            recent.forEach(function (r) {
                var user = r.usuarios ? r.usuarios.username : 'Delegado';
                tickerHTML += '<span class="ticker-item" style="color:#e4e4e7;">Mesa ' + r.junta_numero + (r.establecimiento ? ' — ' + r.establecimiento : '') + ' · <strong style="color:#ffffff;">' + (r.cantidad_votos || 0).toLocaleString() + ' votos</strong> · Delegado: ' + user + '</span><span style="color:#52525b; margin-right:30px;">|</span>';
            });
            tTV.innerHTML = tickerHTML || 'Esperando reportes en tiempo real...';
        }

        // Feed de Actividad Reciente en TV
        var feed = document.getElementById('tv-activity-feed');
        if (feed) {
            var feedHTML = '';
            data.slice(0, 15).forEach(function (r) {
                var user = r.usuarios ? r.usuarios.username : 'Delegado';
                var hora = new Date(r.created_at).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
                var totalCalc = r.cantidad_votos + (r.votos_blancos || 0) + (r.votos_nulos || 0);
                var isSospecha = r.total_sufragantes && r.total_sufragantes > 0 && (totalCalc !== r.total_sufragantes || (r.votos_nulos || 0) > r.total_sufragantes * 0.15);
                var borderAccent = isSospecha ? '#991b1b' : '#166534';
                var badgeBg = isSospecha ? 'rgba(153,27,27,0.35)' : 'rgba(22,101,52,0.3)';
                var badgeBorder = isSospecha ? 'rgba(248,113,113,0.45)' : 'rgba(74,222,128,0.35)';
                var badgeTextColor = isSospecha ? '#fecaca' : '#bbf7d0';
                var badgeText = isSospecha ? 'REVISAR' : 'VERIFICADO';
                feedHTML += `<div style="background:#181b22; border:1px solid ${isSospecha ? 'rgba(153,27,27,0.55)' : '#262a33'}; border-left:3px solid ${borderAccent}; border-radius:4px; padding:10px 14px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-shrink:0;">
                    <div style="flex:1; min-width:0;">
                        <div style="display:flex; align-items:center; gap:8px;">
                            <span style="font-size:0.86rem; font-weight:700; color:#f4f4f5; white-space:nowrap;">Mesa ${r.junta_numero} ${r.genero ? '(' + r.genero.charAt(0) + ')' : ''}</span>
                            <span style="background:${badgeBg}; border:1px solid ${badgeBorder}; color:${badgeTextColor}; padding:1px 6px; border-radius:3px; font-size:0.6rem; font-weight:700; letter-spacing:0.6px;">${badgeText}</span>
                        </div>
                        <div style="font-size:0.74rem; color:#d4d4d8; margin-top:3px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${r.establecimiento || 'Recinto no especificado'}</div>
                        <div style="font-size:0.68rem; color:#71717a; margin-top:2px;">Delegado: ${user} &nbsp;&middot;&nbsp; ${hora}</div>
                    </div>
                    <div style="text-align:right; flex-shrink:0;">
                        <div style="font-size:1.25rem; font-weight:700; color:#ffffff; line-height:1;">${(r.cantidad_votos || 0).toLocaleString()}</div>
                        <div style="font-size:0.64rem; color:#9ca3af; margin-top:4px;">Blancos: ${r.votos_blancos || 0} &middot; Nulos: ${r.votos_nulos || 0}</div>
                    </div>
                </div>`;
            });
            feed.innerHTML = feedHTML || '<div style="text-align:center; color:#71717a; padding:24px; font-size:0.84rem;">Esperando actas...</div>';
        }

        // Top Mesas
        var topMesas = document.getElementById('tv-top-mesas');
        if (topMesas) {
            var sorted = data.slice().sort(function (a, b) { return b.cantidad_votos - a.cantidad_votos; });
            var topHTML = '';
            sorted.slice(0, 20).forEach(function (r, i) {
                var user = r.usuarios ? r.usuarios.username : '—';
                var rankNum = (i + 1 < 10 ? '0' : '') + (i + 1);
                var rankBg = i === 0 ? '#e4e4e7' : '#262a33';
                var rankColor = i === 0 ? '#111827' : '#d4d4d8';
                topHTML += `<div style="display:flex; align-items:center; gap:10px; padding:8px 10px; border-radius:4px; background:#181b22; border:1px solid #262a33; flex-shrink:0;">
                    <span style="display:inline-flex; align-items:center; justify-content:center; width:24px; height:24px; border-radius:3px; background:${rankBg}; color:${rankColor}; font-size:0.7rem; font-weight:700; flex-shrink:0;">${rankNum}</span>
                    <div style="flex:1; min-width:0;">
                        <div style="font-size:0.78rem; font-weight:600; color:#f4f4f5; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">Mesa ${r.junta_numero} ${r.genero ? '(' + r.genero.charAt(0) + ')' : ''}</div>
                        <div style="font-size:0.66rem; color:#71717a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${r.establecimiento || 'Sin recinto'} &middot; ${user}</div>
                    </div>
                    <div style="font-size:0.95rem; font-weight:700; color:#ffffff; flex-shrink:0;">${(r.cantidad_votos || 0).toLocaleString()}</div>
                </div>`;
            });
            topMesas.innerHTML = topHTML || '<div style="text-align:center; color:#71717a; padding:24px; font-size:0.8rem;">Sin datos registrados</div>';
        }

        // Alertas SOS (ya obtenidas arriba en paralelo)
        var alertasFeed = document.getElementById('tv-alertas-feed');
        if (alertasFeed) {
            var labelHTML = '<div style="background:rgba(153,27,27,0.2); border-bottom:1px solid rgba(153,27,27,0.45); padding:8px 14px; font-size:0.68rem; color:#fca5a5; text-transform:uppercase; letter-spacing:1px; font-weight:700;">Alertas SOS (' + alertas.length + ')</div>';
            if (alertas.length === 0) {
                alertasFeed.innerHTML = labelHTML + '<div style="text-align:center; color:#71717a; font-size:0.76rem; padding:14px;">Sin alertas activas</div>';
            } else {
                var aHTML = labelHTML + '<div style="padding:10px; display:flex; flex-direction:column; gap:6px;">';
                alertas.forEach(function (a) {
                    var user = a.usuarios ? a.usuarios.username : 'Desconocido';
                    var h = new Date(a.created_at).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
                    aHTML += `<div style="background:rgba(153,27,27,0.14); border:1px solid rgba(185,28,28,0.45); border-left:3px solid #b91c1c; border-radius:4px; padding:8px 10px;">
                        <div style="font-size:0.76rem; font-weight:700; color:#fecaca;">${a.establecimiento}</div>
                        <div style="font-size:0.7rem; color:#e4e4e7; margin-top:2px;">${a.mensaje}</div>
                        <div style="font-size:0.64rem; color:#9ca3af; margin-top:3px;">${user} &middot; ${h}</div>
                    </div>`;
                });
                aHTML += '</div>';
                alertasFeed.innerHTML = aHTML;
            }
        }

        // Helper corporativo para renderizar cada gráfico de dona de Modo TV
        function renderTVDoughnut(canvasId, sumElId, items) {
            var canvas = document.getElementById(canvasId);
            if (!canvas) return;
            if (tvDistCharts[canvasId]) {
                tvDistCharts[canvasId].destroy();
                tvDistCharts[canvasId] = null;
            }
            var grandTotal = items.reduce(function (acc, it) { return acc + it.val; }, 0);
            var sumEl = document.getElementById(sumElId);
            if (sumEl) sumEl.textContent = grandTotal.toLocaleString() + ' votos';

            var hasData = grandTotal > 0;
            var chartLabels = hasData
                ? items.map(function (it) { return it.label + ' (' + it.val.toLocaleString() + ')'; })
                : ['Sin votos registrados'];
            var chartValues = hasData
                ? items.map(function (it) { return it.val; })
                : [1];
            var chartColors = hasData
                ? items.map(function (it) { return it.color; })
                : ['#262a33'];

            var ctx = canvas.getContext('2d');
            tvDistCharts[canvasId] = new Chart(ctx, {
                type: 'doughnut',
                data: {
                    labels: chartLabels,
                    datasets: [{
                        data: chartValues,
                        backgroundColor: chartColors,
                        borderColor: '#14161b',
                        borderWidth: hasData ? 2 : 0
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    cutout: '62%',
                    plugins: {
                        tooltip: { enabled: hasData },
                        legend: {
                            position: 'right',
                            labels: {
                                color: hasData ? '#d4d4d8' : '#71717a',
                                font: { family: 'Inter, sans-serif', size: 10, weight: '600' },
                                boxWidth: 8,
                                boxHeight: 8,
                                padding: 5
                            }
                        }
                    }
                }
            });
        }

        function sumField(field) {
            return data.reduce(function (s, r) { return s + (r[field] || 0); }, 0);
        }

        // 1. Alcalde
        renderTVDoughnut('chart-tv-distribucion', 'tv-sum-alcalde', [
            { label: 'Fabián L17-18', val: totalVotos, color: '#3b82f6' },
            { label: 'Lucero L1', val: sumField('alc_l1'), color: '#b91c1c' },
            { label: 'Ponce L12-4', val: sumField('alc_l4'), color: '#b45309' },
            { label: 'Jácome L7', val: sumField('alc_l7'), color: '#047857' },
            { label: 'Castillo L63', val: sumField('alc_l63'), color: '#6d28d9' },
            { label: 'Proaño L105', val: sumField('alc_l105'), color: '#0f766e' },
            { label: 'Blancos', val: totalBlancos, color: '#71717a' },
            { label: 'Nulos', val: totalNulos, color: '#3f3f46' }
        ]);

        // 2. Prefecto
        renderTVDoughnut('chart-tv-prefecto', 'tv-sum-prefecto', [
            { label: 'Chulde L1', val: sumField('pref_l1'), color: '#b91c1c' },
            { label: 'Romo L12-4', val: sumField('pref_l4'), color: '#b45309' },
            { label: 'Poso L7', val: sumField('pref_l7'), color: '#047857' },
            { label: 'J. Robles L63', val: sumField('pref_l63'), color: '#6d28d9' },
            { label: 'Blancos', val: sumField('pref_blancos'), color: '#71717a' },
            { label: 'Nulos', val: sumField('pref_nulos'), color: '#3f3f46' }
        ]);

        // 3. Concejales Urbanos
        renderTVDoughnut('chart-tv-cu', 'tv-sum-cu', [
            { label: 'Lista 17-18', val: sumField('cu_l1718'), color: '#3b82f6' },
            { label: 'Lista 1', val: sumField('cu_l1'), color: '#b91c1c' },
            { label: 'Lista 12-4', val: sumField('cu_l4'), color: '#b45309' },
            { label: 'Lista 7', val: sumField('cu_l7'), color: '#047857' },
            { label: 'Lista 63', val: sumField('cu_l63'), color: '#6d28d9' },
            { label: 'Lista 105', val: sumField('cu_l105'), color: '#0f766e' },
            { label: 'Blancos', val: sumField('cu_blancos'), color: '#71717a' },
            { label: 'Nulos', val: sumField('cu_nulos'), color: '#3f3f46' }
        ]);

        // 4. Concejales Rurales
        renderTVDoughnut('chart-tv-cr', 'tv-sum-cr', [
            { label: 'Lista 17-18', val: sumField('cr_l1718'), color: '#3b82f6' },
            { label: 'Lista 1', val: sumField('cr_l1'), color: '#b91c1c' },
            { label: 'Lista 12-4', val: sumField('cr_l4'), color: '#b45309' },
            { label: 'Lista 7', val: sumField('cr_l7'), color: '#047857' },
            { label: 'Lista 63', val: sumField('cr_l63'), color: '#6d28d9' },
            { label: 'Lista 105', val: sumField('cr_l105'), color: '#0f766e' },
            { label: 'Blancos', val: sumField('cr_blancos'), color: '#71717a' },
            { label: 'Nulos', val: sumField('cr_nulos'), color: '#3f3f46' }
        ]);

        // 5. Junta Parroquial
        renderTVDoughnut('chart-tv-jp', 'tv-sum-jp', [
            { label: 'Lista 17-18', val: sumField('jp_l1718'), color: '#3b82f6' },
            { label: 'Lista 1', val: sumField('jp_l1'), color: '#b91c1c' },
            { label: 'Lista 7', val: sumField('jp_l7'), color: '#047857' },
            { label: 'Lista 12-4', val: sumField('jp_l124'), color: '#b45309' },
            { label: 'Lista 63', val: sumField('jp_l63'), color: '#6d28d9' },
            { label: 'Lista 105', val: sumField('jp_l105'), color: '#0f766e' },
            { label: 'Blancos', val: sumField('jp_blancos'), color: '#71717a' },
            { label: 'Nulos', val: sumField('jp_nulos'), color: '#3f3f46' }
        ]);
    };

    // ================================================
    // CHAT INTERNO (WAR ROOM)
    // ================================================
    window._toggleChat = function () {
        var panel = document.getElementById('chat-panel');
        var fab = document.getElementById('chat-fab');
        panel.classList.toggle('active');
        if (panel.classList.contains('active')) {
            fab.classList.remove('has-unread');
            var msgs = document.getElementById('chat-messages');
            msgs.scrollTop = msgs.scrollHeight;
        }
    };

    async function fetchChatMessages() {
        if (!currentUser) return;
        var res = await supabase.from('mensajes').select('*, usuarios(username)').order('created_at', { ascending: true }).limit(50);
        if (res.error) return console.error('Error chat:', res.error);
        var container = document.getElementById('chat-messages');
        container.innerHTML = '';
        _knownChatIds = {};
        (res.data || []).forEach(appendChatMessage);
        container.scrollTop = container.scrollHeight;
    }

    async function syncChatMessagesSilent() {
        if (!currentUser) return;
        var res = await supabase.from('mensajes').select('*, usuarios(username)').order('created_at', { ascending: true }).limit(50);
        if (res.error || !res.data) return;
        var hasNew = false;
        var lastNew = null;
        res.data.forEach(function (m) {
            if (m.id != null && !_knownChatIds[String(m.id)]) {
                appendChatMessage(m);
                if (m.user_id !== currentUser.id) {
                    hasNew = true;
                    lastNew = m;
                }
            }
        });
        if (hasNew && lastNew) {
            var panel = document.getElementById('chat-panel');
            var uname = lastNew.usuarios ? lastNew.usuarios.username : 'Usuario';
            if (panel && !panel.classList.contains('active')) {
                var fab = document.getElementById('chat-fab');
                if (fab) fab.classList.add('has-unread');
                audioDing.play().catch(function () { });
                sendPushNotification('Nuevo mensaje', { body: uname + ': ' + lastNew.mensaje, icon: 'https://cdn-icons-png.flaticon.com/512/1041/1041916.png' });
            } else if (document.hidden) {
                sendPushNotification('Nuevo mensaje', { body: uname + ': ' + lastNew.mensaje, icon: 'https://cdn-icons-png.flaticon.com/512/1041/1041916.png' });
            }
        }
    }

    window._appendChatMessage = appendChatMessage;
    function appendChatMessage(msg) {
        if (msg.id != null) {
            if (_knownChatIds[String(msg.id)]) return;
            _knownChatIds[String(msg.id)] = true;
        }
        var container = document.getElementById('chat-messages');
        if (!container) return;
        var isMine = currentUser && msg.user_id === currentUser.id;
        var div = document.createElement('div');
        div.className = 'chat-msg ' + (isMine ? 'mine' : 'others');

        var userHtml = isMine ? '' : '<div class="chat-msg-user">' + (msg.usuarios ? msg.usuarios.username : 'Usuario') + '</div>';
        div.innerHTML = userHtml + '<div>' + msg.mensaje + '</div>';

        container.appendChild(div);

        if (container.scrollHeight - container.scrollTop < container.clientHeight + 100) {
            container.scrollTop = container.scrollHeight;
        }
    }

    window._sendChatMessage = async function () {
        if (!currentUser) return;
        var input = document.getElementById('chat-input');
        var text = input.value.trim();
        if (!text) return;

        input.value = '';
        try {
            var res = await supabase.from('mensajes').insert([{
                user_id: currentUser.id,
                mensaje: text
            }]).select('*, usuarios(username)').single();
            if (res.error) throw res.error;
            if (res.data) appendChatMessage(res.data);
            notifyLiveUpdate('chat');
        } catch (e) {
            showToast('Error enviando mensaje: ' + e.message, 'error');
            input.value = text;
        }
    };

    // ================================================
    // PWA OFFLINE SYNC
    // ================================================
    function base64ToFile(b64, filename) {
        var arr = b64.split(','), mime = arr[0].match(/:(.*?);/)[1];
        var bstr = atob(arr[1]), n = bstr.length, u8arr = new Uint8Array(n);
        while (n--) { u8arr[n] = bstr.charCodeAt(n); }
        return new File([u8arr], filename, { type: mime });
    }

    window.addEventListener('online', async function () {
        setupRealtime();
        runLiveSync('online');
        var queue = JSON.parse(localStorage.getItem('offlineVotesQueue') || '[]');
        if (queue.length === 0) return;

        showToast('Conexión restaurada. Sincronizando datos pendientes...', 'success');
        var failedQueue = [];
        var syncedCount = 0;
        for (var i = 0; i < queue.length; i++) {
            var q = queue[i];
            try {
                var file = base64ToFile(q.evidencia_b64, q.fileName || 'evidencia_offline.jpg');
                var publicUrl = await uploadFile(file);

                var payload = Object.assign({}, q);
                delete payload.evidencia_b64;
                delete payload.fileName;
                payload.evidencia_url = publicUrl;

                var res = await supabase.from('votos').insert([payload]);
                if (res.error) throw res.error;
                syncedCount++;
            } catch (e) {
                console.error('Error sync offline:', e);
                failedQueue.push(q);
            }
        }
        localStorage.setItem('offlineVotesQueue', JSON.stringify(failedQueue));
        if (syncedCount > 0) notifyLiveUpdate('votos');
        if (failedQueue.length === 0) showToast('Todos los votos pendientes han sido sincronizados.');
        else showToast('Algunos votos no se pudieron subir. Se reintentará.', 'error');
    });

    // ================================================
    // VINCULAR EVENTOS
    // ================================================
    var btnLogin = document.getElementById('btn-login');
    if (btnLogin) {
        btnLogin.addEventListener('click', function (e) {
            e.preventDefault();
            login();
        });
    }
    var cuForm = document.getElementById('form-create-user');
    if (cuForm) cuForm.addEventListener('submit', adminCreateUser);
    var mForm = document.getElementById('form-mesa');
    if (mForm) mForm.addEventListener('submit', submitVote);
    document.querySelectorAll('input[inputmode="numeric"]').forEach(function (inp) {
        inp.addEventListener('input', function () {
            var clean = this.value.replace(/\D/g, '');
            if (this.value !== clean) this.value = clean;
        });
    });
    var fInput = document.getElementById('evidencia-archivo');
    if (fInput) {
        fInput.addEventListener('change', function (e) {
            var fn = document.getElementById('file-name');
            var fw = document.querySelector('.file-upload-wrapper');
            if (e.target.files.length > 0) { fn.textContent = e.target.files[0].name; fw.classList.add('has-file'); }
            else { fn.textContent = 'Seleccione o adjunte un archivo'; fw.classList.remove('has-file'); }
        });
    }

    // ================================================
    // ARRASTRAR BOTÓN MODO OSCURO
    // ================================================
    var darkModeBtn = document.getElementById('btn-dark-mode');
    if (darkModeBtn) {
        var isDragging = false;
        var hasMoved = false;
        var startX, startY, initialX, initialY;

        function dragStart(e) {
            isDragging = true;
            hasMoved = false;
            var clientX = e.touches ? e.touches[0].clientX : e.clientX;
            var clientY = e.touches ? e.touches[0].clientY : e.clientY;
            startX = clientX;
            startY = clientY;
            initialX = darkModeBtn.offsetLeft;
            initialY = darkModeBtn.offsetTop;
            darkModeBtn.style.transition = 'none';
        }

        function dragMove(e) {
            if (!isDragging) return;
            var clientX = e.touches ? e.touches[0].clientX : e.clientX;
            var clientY = e.touches ? e.touches[0].clientY : e.clientY;
            var dx = clientX - startX;
            var dy = clientY - startY;
            if (Math.abs(dx) > 5 || Math.abs(dy) > 5) hasMoved = true;
            if (hasMoved && e.cancelable) e.preventDefault(); // Prevent scrolling
            darkModeBtn.style.left = (initialX + dx) + 'px';
            darkModeBtn.style.top = (initialY + dy) + 'px';
            darkModeBtn.style.right = 'auto';
            darkModeBtn.style.bottom = 'auto';
        }

        function dragEnd(e) {
            if (!isDragging) return;
            isDragging = false;
            darkModeBtn.style.transition = '';
        }

        darkModeBtn.addEventListener('mousedown', dragStart);
        document.addEventListener('mousemove', dragMove, { passive: false });
        document.addEventListener('mouseup', dragEnd);

        darkModeBtn.addEventListener('touchstart', dragStart, { passive: false });
        document.addEventListener('touchmove', dragMove, { passive: false });
        document.addEventListener('touchend', dragEnd);

        // Interceptar click original para no disparar toggle si se arrastró
        darkModeBtn.addEventListener('click', function (e) {
            if (hasMoved) {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        }, true);
    }

    // ================================================
    // GENERADOR LEGAL DE IMPUGNACIÓN (PDF)
    // ================================================
    window._generateImpugnacion = function (b64Data) {
        if (typeof window.jspdf === 'undefined' || typeof window.jspdf.jsPDF === 'undefined') {
            return showToast('El generador de PDF aún está cargando. Intenta de nuevo.', 'error');
        }
        var rec = JSON.parse(decodeURIComponent(atob(b64Data)));
        var d = new Date().toLocaleDateString('es-EC', { year: 'numeric', month: 'long', day: 'numeric' });

        showToast('Generando PDF Legal...', 'success');

        var doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
        var pageW = doc.internal.pageSize.getWidth();
        var margin = 20;
        var contentW = pageW - margin * 2;
        var y = 20;

        // ---- ENCABEZADO ----
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(14);
        doc.text('CONSEJO NACIONAL ELECTORAL', pageW / 2, y, { align: 'center' });
        y += 8;
        doc.setFontSize(12);
        doc.text('JUNTA PROVINCIAL ELECTORAL', pageW / 2, y, { align: 'center' });
        y += 7;
        doc.setFontSize(11);
        // Subrayado manual
        var titleText = 'FORMULARIO DE IMPUGNACI\u00d3N DE ESCRUTINIO';
        var titleW = doc.getTextWidth(titleText);
        doc.text(titleText, pageW / 2, y, { align: 'center' });
        doc.setLineWidth(0.3);
        doc.line(pageW / 2 - titleW / 2, y + 1, pageW / 2 + titleW / 2, y + 1);
        y += 15;

        // ---- FECHA ----
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(11);
        doc.text('Quito, ' + d, pageW - margin, y, { align: 'right' });
        y += 12;

        // ---- CUERPO ----
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(11);
        var intro = 'Se\u00f1ores Vocales de la Junta Provincial Electoral:';
        doc.text(intro, margin, y);
        y += 10;

        var parrafo1 = 'Yo, en mi calidad de Delegado/Procurador de la campa\u00f1a pol\u00edtica de Fabi\u00e1n Robles,' +
            ' comparezco ante ustedes y presento formal IMPUGNACI\u00d3N Y RECLAMACI\u00d3N NUM\u00c9RICA a' +
            ' los resultados del escrutinio de la Mesa Receptora del Voto N\u00b0 ' + rec.junta_numero +
            ' ' + (rec.genero || '') + ', ubicada en el recinto electoral ' + (rec.establecimiento || 'No especificado') + '.';
        var parrafo1Lines = doc.splitTextToSize(parrafo1, contentW);
        doc.text(parrafo1Lines, margin, y);
        y += parrafo1Lines.length * 6 + 8;

        // ---- FUNDAMENTOS ----
        doc.setFont('helvetica', 'bold');
        doc.text('FUNDAMENTOS DE HECHO:', margin, y);
        y += 8;

        doc.setFont('helvetica', 'normal');
        var parrafo2 = 'Durante el proceso de escrutinio, nuestro sistema de control electoral detect\u00f3 inconsistencias' +
            ' matem\u00e1ticas severas que vician de nulidad el acta levantada. Los datos reportados son:';
        var parrafo2Lines = doc.splitTextToSize(parrafo2, contentW);
        doc.text(parrafo2Lines, margin, y);
        y += parrafo2Lines.length * 6 + 8;

        // ---- TABLA DE DATOS ----
        var colW1 = contentW * 0.65;
        var colW2 = contentW * 0.35;
        var rowH = 9;
        var tableData = [
            ['Total Sufragantes (Padr\u00f3n):', String(rec.total_sufragantes || 'N/A')],
            ['Votos V\u00e1lidos (F. Robles):', String(rec.cantidad_votos)],
            ['Votos Blancos:', String(rec.votos_blancos || 0)],
            ['Votos Nulos:', String(rec.votos_nulos || 0)]
        ];
        tableData.forEach(function (row, i) {
            doc.setFillColor(i % 2 === 0 ? 245 : 255, i % 2 === 0 ? 245 : 255, i % 2 === 0 ? 245 : 255);
            doc.rect(margin, y, colW1, rowH, 'FD');
            doc.rect(margin + colW1, y, colW2, rowH, 'FD');
            doc.setFont('helvetica', 'normal');
            doc.text(row[0], margin + 2, y + 6);
            doc.setFont('helvetica', 'bold');
            doc.text(row[1], margin + colW1 + 2, y + 6);
            y += rowH;
        });
        y += 10;

        // ---- CONCLUSIÓN ----
        doc.setFont('helvetica', 'normal');
        var parrafo3 = 'Estas irregularidades contravienen lo estipulado en el C\u00f3digo de la Democracia, ya sea por' +
            ' inconsistencia num\u00e9rica (la suma no cuadra con los sufragantes) o porcentaje an\u00f3malo de nulos/blancos.' +
            ' Por lo cual solicitamos la apertura de urnas y recuento voto a voto de la mencionada junta.' +
            ' Adjuntamos evidencia fotogr\u00e1fica del acta adulterada como anexo a este documento.';
        var parrafo3Lines = doc.splitTextToSize(parrafo3, contentW);
        doc.text(parrafo3Lines, margin, y);
        y += parrafo3Lines.length * 6 + 25;

        // ---- FIRMA ----
        var firmaX = pageW / 2;
        doc.setLineWidth(0.5);
        doc.line(firmaX - 35, y, firmaX + 35, y);
        y += 6;
        doc.setFont('helvetica', 'bold');
        doc.text('FIRMA DEL DELEGADO POL\u00cdTICO', firmaX, y, { align: 'center' });
        y += 6;
        doc.setFont('helvetica', 'normal');
        doc.text('Campa\u00f1a Fabi\u00e1n Robles', firmaX, y, { align: 'center' });

        // ---- GUARDAR ----
        doc.save('Impugnacion_Mesa_' + rec.junta_numero + '.pdf');
    };


    initDarkMode();

    console.log('App lista. Vista:', currentView);
});
