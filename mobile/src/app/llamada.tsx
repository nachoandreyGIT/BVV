import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Vibration,
  ActivityIndicator,
  Platform,
  BackHandler,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Room, RoomEvent, Participant } from 'livekit-client';
import { supabase } from '../lib/supabase';
import {
  initLiveKitGlobals,
  ensureMicrophonePermission,
  startVoiceAudioSession,
  setVoiceSpeakerEnabled,
  stopVoiceAudioSession,
} from '../lib/livekit';

const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL || 'https://bomberos-veronica.vercel.app';

interface LlamadaVozRow {
  id: string;
  alerta_id?: string | null;
  socio_id: string;
  room_name: string;
  estado: 'llamando' | 'activa' | 'rechazada' | 'finalizada' | 'sin_respuesta';
  iniciada_por?: string | null;
  created_at: string;
}

type CallPhase = 'cargando' | 'entrante' | 'conectando' | 'activa' | 'finalizada' | 'error';

export default function LlamadaScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ callId?: string }>();
  const rawCallId = Array.isArray(params.callId) ? params.callId[0] : params.callId;

  const [call, setCall] = useState<LlamadaVozRow | null>(null);
  const [socioId, setSocioId] = useState<string | null>(null);
  const [phase, setPhase] = useState<CallPhase>('cargando');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [remoteSpeaking, setRemoteSpeaking] = useState(false);

  const roomRef = useRef<Room | null>(null);
  const callRef = useRef<LlamadaVozRow | null>(null);
  const phaseRef = useRef<CallPhase>('cargando');
  const leavingRef = useRef(false);

  useEffect(() => {
    callRef.current = call;
  }, [call]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const stopVibration = useCallback(() => {
    if (Platform.OS !== 'web') {
      try {
        Vibration.cancel();
      } catch {
        // Ignorar
      }
    }
  }, []);

  const cleanupAudioAndRoom = useCallback(async () => {
    stopVibration();
    if (roomRef.current) {
      try {
        await roomRef.current.disconnect();
      } catch {
        // Ignorar
      }
      roomRef.current = null;
    }
    await stopVoiceAudioSession();
  }, [stopVibration]);

  const exitScreen = useCallback(async () => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    await cleanupAudioAndRoom();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, [cleanupAudioAndRoom]);

  // 1. Cargar los datos de la llamada entrante desde Supabase
  useEffect(() => {
    let cancelled = false;

    const loadCall = async () => {
      try {
        const storedSocioId = await AsyncStorage.getItem('socioId');
        if (cancelled) return;
        setSocioId(storedSocioId);

        if (!storedSocioId) {
          setPhase('finalizada');
          setErrorMessage('Iniciá sesión en la app para recibir llamadas del cuartel.');
          return;
        }

        let row: LlamadaVozRow | null = null;
        if (rawCallId) {
          const { data } = await supabase
            .from('llamadas_voz')
            .select('*')
            .eq('id', rawCallId)
            .maybeSingle();
          row = (data as LlamadaVozRow) || null;
        } else {
          const fiveMinAgo = new Date(Date.now() - 5 * 60_000).toISOString();
          const { data } = await supabase
            .from('llamadas_voz')
            .select('*')
            .eq('socio_id', storedSocioId)
            .eq('estado', 'llamando')
            .gte('created_at', fiveMinAgo)
            .order('created_at', { ascending: false })
            .limit(1);
          row = (data?.[0] as LlamadaVozRow) || null;
        }

        if (cancelled) return;

        if (!row) {
          setPhase('finalizada');
          setErrorMessage('La llamada ya no está disponible.');
          return;
        }

        setCall(row);

        if (row.estado === 'llamando') {
          setPhase('entrante');
        } else if (row.estado === 'activa') {
          // Si por reconexión vuelve a abrir la pantalla, permitir reconectar
          setPhase('entrante');
        } else {
          setPhase('finalizada');
          setErrorMessage('El cuartel finalizó la llamada antes de ser atendida.');
        }
      } catch (e: any) {
        if (!cancelled) {
          setPhase('error');
          setErrorMessage(e?.message || 'Error consultando el estado de la llamada.');
        }
      }
    };

    loadCall();
    return () => {
      cancelled = true;
    };
  }, [rawCallId]);

  // 2. Vigilar si el cuartelero corta antes o durante la llamada (Realtime + respaldo polling 2.5s)
  useEffect(() => {
    if (!call?.id) return;
    const callId = call.id;

    const handleRemoteEnd = (estado: string) => {
      if (
        estado === 'finalizada' ||
        estado === 'sin_respuesta' ||
        estado === 'rechazada'
      ) {
        if (!leavingRef.current && phaseRef.current !== 'finalizada') {
          exitScreen();
        }
      }
    };

    const channel = supabase
      .channel(`llamada_screen_${callId}_${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'llamadas_voz',
        },
        (payload) => {
          const updated = payload.new as LlamadaVozRow | undefined;
          if (updated && updated.id === callId) {
            handleRemoteEnd(updated.estado);
          }
        }
      )
      .subscribe();

    const statusPoll = setInterval(async () => {
      if (leavingRef.current) return;
      try {
        const { data } = await supabase
          .from('llamadas_voz')
          .select('estado')
          .eq('id', callId)
          .maybeSingle();
        if (data?.estado) {
          handleRemoteEnd(data.estado);
        }
      } catch {
        // Ignorar errores transitorios
      }
    }, 2500);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(statusPoll);
    };
  }, [call?.id, exitScreen]);

  // 3. Vibración continua mientras suena la llamada entrante
  useEffect(() => {
    if (phase === 'entrante' && Platform.OS !== 'web') {
      Vibration.vibrate([0, 600, 400], true);
      return () => stopVibration();
    }
    stopVibration();
  }, [phase, stopVibration]);

  // 4. Cronómetro mientras la llamada está activa
  useEffect(() => {
    if (phase !== 'activa') return;
    const timer = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [phase]);

  // 5. Bloquear botón Atrás en Android durante llamada entrante/activa para evitar cortes accidentales
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (phaseRef.current === 'finalizada' || phaseRef.current === 'error') {
        exitScreen();
      }
      return true;
    });
    return () => sub.remove();
  }, [exitScreen]);

  // 6. Limpieza al desmontar pantalla
  useEffect(() => {
    return () => {
      cleanupAudioAndRoom();
    };
  }, [cleanupAudioAndRoom]);

  const handleAcceptCall = async () => {
    const activeRow = callRef.current;
    const currentSocioId = socioId || (await AsyncStorage.getItem('socioId'));
    if (!activeRow || !currentSocioId) return;

    stopVibration();
    setPhase('conectando');
    setErrorMessage(null);

    try {
      if (Platform.OS !== 'web') {
        const lkReady = initLiveKitGlobals();
        if (!lkReady) {
          throw new Error(
            'El módulo de voz en vivo requiere la app instalada (no disponible en Expo Go).'
          );
        }
      }

      const hasMic = await ensureMicrophonePermission();
      if (!hasMic) {
        throw new Error(
          'Permiso de micrófono denegado. Habilitalo en la configuración del teléfono para hablar con el cuartel.'
        );
      }

      let socioNombre = 'Vecino';
      try {
        const { data: socioData } = await supabase
          .from('socios')
          .select('nombre')
          .eq('id', currentSocioId)
          .maybeSingle();
        if (socioData?.nombre) socioNombre = socioData.nombre;
      } catch {
        // Ignorar
      }

      const res = await fetch(`${API_BASE_URL}/api/voice/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alertaId: activeRow.alerta_id || undefined,
          callId: activeRow.id,
          role: 'vecino',
          socioId: currentSocioId,
          displayName: socioNombre,
        }),
      });

      const tokenData = await res.json();
      if (!res.ok) {
        throw new Error(
          tokenData?.error || 'No se pudo obtener autorización para la llamada.'
        );
      }

      await startVoiceAudioSession(true);
      setSpeakerOn(true);

      const room = new Room({
        adaptiveStream: false,
        dynacast: false,
        audioCaptureDefaults: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      roomRef.current = room;

      room.on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
        const localId = room.localParticipant?.identity;
        setRemoteSpeaking(speakers.some((s) => s.identity !== localId));
      });

      room.on(RoomEvent.ParticipantDisconnected, () => {
        if (!leavingRef.current && phaseRef.current === 'activa') {
          supabase
            .from('llamadas_voz')
            .update({ estado: 'finalizada', ended_at: new Date().toISOString() })
            .eq('id', activeRow.id);
          exitScreen();
        }
      });

      room.on(RoomEvent.Disconnected, () => {
        if (!leavingRef.current && phaseRef.current === 'activa') {
          exitScreen();
        }
      });

      await room.connect(tokenData.wsUrl, tokenData.token);
      await room.localParticipant.setMicrophoneEnabled(true);
      await setVoiceSpeakerEnabled(true);

      await supabase
        .from('llamadas_voz')
        .update({ estado: 'activa' })
        .eq('id', activeRow.id);

      setIsMuted(false);
      setElapsedSeconds(0);
      setPhase('activa');
    } catch (err: any) {
      console.error('[LlamadaScreen] Error conectando audio:', err);
      await cleanupAudioAndRoom();
      setPhase('error');
      setErrorMessage(
        err?.message ||
          'No se pudo establecer el audio en vivo. Podés llamar al 100 o 911.'
      );
    }
  };

  const handleRejectCall = async () => {
    const activeRow = callRef.current;
    stopVibration();
    if (activeRow) {
      await supabase
        .from('llamadas_voz')
        .update({ estado: 'rechazada', ended_at: new Date().toISOString() })
        .eq('id', activeRow.id);
    }
    await exitScreen();
  };

  const handleHangUp = async () => {
    const activeRow = callRef.current;
    if (activeRow) {
      await supabase
        .from('llamadas_voz')
        .update({ estado: 'finalizada', ended_at: new Date().toISOString() })
        .eq('id', activeRow.id);
    }
    await exitScreen();
  };

  const handleToggleMute = async () => {
    const room = roomRef.current;
    if (!room) return;
    try {
      const nextMuted = !isMuted;
      await room.localParticipant.setMicrophoneEnabled(!nextMuted);
      setIsMuted(nextMuted);
    } catch (e) {
      console.warn('[LlamadaScreen] Error cambiando micrófono:', e);
    }
  };

  const handleToggleSpeaker = async () => {
    const nextSpeaker = !speakerOn;
    setSpeakerOn(nextSpeaker);
    await setVoiceSpeakerEnabled(nextSpeaker);
  };

  const formatTime = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60)
      .toString()
      .padStart(2, '0');
    const secs = (totalSeconds % 60).toString().padStart(2, '0');
    return `${mins}:${secs}`;
  };

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: Math.max(insets.top + 24, 56),
          paddingBottom: Math.max(insets.bottom + 24, 40),
        },
      ]}
    >
      <LinearGradient
        colors={
          phase === 'activa'
            ? ['#064e3b', '#022c22', '#000000']
            : phase === 'error'
              ? ['#450a0a', '#0f172a', '#000000']
              : ['#0f172a', '#1e293b', '#000000']
        }
        style={StyleSheet.absoluteFill}
      />

      {/* Cabecera */}
      <View style={styles.topSection}>
        <View
          style={[
            styles.badge,
            phase === 'activa'
              ? styles.badgeActive
              : phase === 'error'
                ? styles.badgeError
                : styles.badgeIncoming,
          ]}
        >
          <Text style={styles.badgeText}>
            {phase === 'activa'
              ? 'EN COMUNICACIÓN CON EL CUARTEL'
              : phase === 'conectando' || phase === 'cargando'
                ? 'CONECTANDO AUDIO SEGURO...'
                : phase === 'error'
                  ? 'NO SE PUDO CONECTAR'
                  : phase === 'finalizada'
                    ? 'LLAMADA FINALIZADA'
                    : call?.alerta_id
                      ? 'EMERGENCIA • BOMBEROS VERÓNICA'
                      : 'LLAMADA DIRECTA • BOMBEROS VERÓNICA'}
          </Text>
        </View>

        <View style={styles.avatarRing}>
          <Text style={styles.avatarIcon}>
            {phase === 'activa' ? '🎙️' : phase === 'error' ? '⚠️' : '🚒'}
          </Text>
        </View>

        <Text style={styles.title}>
          {phase === 'activa'
            ? 'Cuartel Bomberos Verónica'
            : phase === 'conectando' || phase === 'cargando'
              ? 'Conectando...'
              : phase === 'error'
                ? 'Error de comunicación'
                : phase === 'finalizada'
                  ? 'Llamada terminada'
                  : 'EL CUARTEL TE ESTÁ LLAMANDO'}
        </Text>

        {phase === 'entrante' && (
          <Text style={styles.subtitle}>
            Tocá ATENDER para hablar en vivo con el cuartelero.
          </Text>
        )}

        {(phase === 'conectando' || phase === 'cargando') && (
          <View style={{ marginTop: 24, alignItems: 'center' }}>
            <ActivityIndicator size="large" color="#34d399" />
            <Text style={[styles.subtitle, { marginTop: 14 }]}>
              Preparando canal de voz en vivo...
            </Text>
          </View>
        )}

        {phase === 'activa' && (
          <View style={styles.activeInfo}>
            <Text style={styles.timer}>{formatTime(elapsedSeconds)}</Text>
            <View
              style={[
                styles.speakingPill,
                remoteSpeaking ? styles.speakingPillOn : styles.speakingPillIdle,
              ]}
            >
              <Text style={styles.speakingText}>
                {remoteSpeaking
                  ? '🔊 El cuartelero está hablando...'
                  : isMuted
                    ? '🔇 Tu micrófono está silenciado'
                    : '🎙️ Podés hablar con normalidad'}
              </Text>
            </View>
          </View>
        )}

        {(phase === 'error' || phase === 'finalizada') && errorMessage && (
          <Text style={[styles.subtitle, { color: '#fca5a5', marginTop: 16 }]}>
            {errorMessage}
          </Text>
        )}
      </View>

      {/* Controles inferiores */}
      <View style={styles.bottomSection}>
        {phase === 'entrante' && (
          <View style={styles.incomingActions}>
            <TouchableOpacity
              style={styles.acceptButton}
              activeOpacity={0.85}
              onPress={handleAcceptCall}
            >
              <Text style={styles.acceptButtonText}>📞 ATENDER LLAMADA</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.rejectButton}
              activeOpacity={0.85}
              onPress={handleRejectCall}
            >
              <Text style={styles.rejectButtonText}>Rechazar</Text>
            </TouchableOpacity>
          </View>
        )}

        {phase === 'activa' && (
          <View style={styles.activeActions}>
            <View style={styles.controlsRow}>
              <TouchableOpacity
                style={[
                  styles.controlButton,
                  speakerOn && styles.controlButtonActive,
                ]}
                activeOpacity={0.8}
                onPress={handleToggleSpeaker}
              >
                <Text style={styles.controlIcon}>{speakerOn ? '🔊' : '📱'}</Text>
                <Text style={styles.controlLabel}>
                  {speakerOn ? 'Altavoz ON' : 'Auricular'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.controlButton,
                  isMuted && styles.controlButtonWarning,
                ]}
                activeOpacity={0.8}
                onPress={handleToggleMute}
              >
                <Text style={styles.controlIcon}>{isMuted ? '🔇' : '🎙️'}</Text>
                <Text style={styles.controlLabel}>
                  {isMuted ? 'Silenciado' : 'Silenciar'}
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={styles.hangupButton}
              activeOpacity={0.85}
              onPress={handleHangUp}
            >
              <Text style={styles.hangupButtonText}>📵 CORTAR LLAMADA</Text>
            </TouchableOpacity>
          </View>
        )}

        {(phase === 'conectando' ||
          phase === 'cargando' ||
          phase === 'error' ||
          phase === 'finalizada') && (
          <TouchableOpacity
            style={styles.hangupButton}
            activeOpacity={0.85}
            onPress={
              phase === 'error' || phase === 'finalizada'
                ? exitScreen
                : handleHangUp
            }
          >
            <Text style={styles.hangupButtonText}>
              {phase === 'error' || phase === 'finalizada'
                ? 'VOLVER AL INICIO'
                : 'CANCELAR'}
            </Text>
          </TouchableOpacity>
        )}

        <Text style={styles.footerNote}>
          Canal de voz oficial • Ante cortes de señal llame al 100 o 911
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
  },
  topSection: {
    alignItems: 'center',
    marginTop: 12,
  },
  badge: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    marginBottom: 28,
  },
  badgeIncoming: {
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    borderColor: 'rgba(248, 113, 113, 0.6)',
  },
  badgeActive: {
    backgroundColor: 'rgba(16, 185, 129, 0.22)',
    borderColor: 'rgba(52, 211, 153, 0.65)',
  },
  badgeError: {
    backgroundColor: 'rgba(239, 68, 68, 0.25)',
    borderColor: 'rgba(248, 113, 113, 0.6)',
  },
  badgeText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.5,
  },
  avatarRing: {
    width: 126,
    height: 126,
    borderRadius: 63,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 24,
  },
  avatarIcon: {
    fontSize: 58,
  },
  title: {
    color: '#ffffff',
    fontSize: 26,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: 0.5,
  },
  subtitle: {
    color: '#cbd5e1',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginTop: 12,
    maxWidth: 320,
  },
  activeInfo: {
    alignItems: 'center',
    marginTop: 18,
  },
  timer: {
    color: '#6ee7b7',
    fontSize: 42,
    fontWeight: '900',
    letterSpacing: 3,
  },
  speakingPill: {
    marginTop: 14,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  speakingPillOn: {
    backgroundColor: 'rgba(16, 185, 129, 0.28)',
    borderColor: '#34d399',
  },
  speakingPillIdle: {
    backgroundColor: 'rgba(15, 23, 42, 0.7)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  speakingText: {
    color: '#f8fafc',
    fontSize: 14,
    fontWeight: '700',
  },
  bottomSection: {
    width: '100%',
    alignItems: 'center',
  },
  incomingActions: {
    width: '100%',
    gap: 14,
  },
  acceptButton: {
    width: '100%',
    backgroundColor: '#16a34a',
    borderRadius: 18,
    paddingVertical: 20,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#4ade80',
  },
  acceptButtonText: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: 1,
  },
  rejectButton: {
    width: '100%',
    backgroundColor: 'rgba(220, 38, 38, 0.22)',
    borderRadius: 16,
    paddingVertical: 15,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.5)',
  },
  rejectButtonText: {
    color: '#fca5a5',
    fontSize: 16,
    fontWeight: '700',
  },
  activeActions: {
    width: '100%',
    gap: 16,
  },
  controlsRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  controlButton: {
    flex: 1,
    backgroundColor: 'rgba(30, 41, 59, 0.85)',
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  controlButtonActive: {
    backgroundColor: 'rgba(16, 185, 129, 0.28)',
    borderColor: '#34d399',
  },
  controlButtonWarning: {
    backgroundColor: 'rgba(217, 119, 6, 0.3)',
    borderColor: '#fbbf24',
  },
  controlIcon: {
    fontSize: 26,
    marginBottom: 4,
  },
  controlLabel: {
    color: '#f8fafc',
    fontSize: 13,
    fontWeight: '700',
  },
  hangupButton: {
    width: '100%',
    backgroundColor: '#dc2626',
    borderRadius: 18,
    paddingVertical: 18,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#f87171',
  },
  hangupButtonText: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: 1,
  },
  footerNote: {
    color: '#64748b',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 18,
  },
});
