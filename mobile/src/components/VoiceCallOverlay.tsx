import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Vibration,
  ActivityIndicator,
  Platform,
  AppState,
  BackHandler,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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

type CallPhase = 'entrante' | 'conectando' | 'activa' | 'error';

interface VoiceCallOverlayProps {
  pendingCallId?: string | null;
  onPendingCallHandled?: () => void;
}

export default function VoiceCallOverlay({
  pendingCallId,
  onPendingCallHandled,
}: VoiceCallOverlayProps) {
  const insets = useSafeAreaInsets();
  const [socioId, setSocioId] = useState<string | null>(null);
  const [activeCall, setActiveCall] = useState<LlamadaVozRow | null>(null);
  const [phase, setPhase] = useState<CallPhase>('entrante');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [remoteSpeaking, setRemoteSpeaking] = useState(false);

  const roomRef = useRef<Room | null>(null);
  const activeCallRef = useRef<LlamadaVozRow | null>(null);
  const phaseRef = useRef<CallPhase>('entrante');
  const dismissingRef = useRef(false);
  const onPendingHandledRef = useRef(onPendingCallHandled);

  useEffect(() => {
    onPendingHandledRef.current = onPendingCallHandled;
  }, [onPendingCallHandled]);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  // Cargar socioId desde AsyncStorage y re-chequear al volver al frente
  const refreshSocioId = useCallback(async () => {
    try {
      const id = await AsyncStorage.getItem('socioId');
      setSocioId((prev) => (prev !== id ? id : prev));
      return id;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    refreshSocioId();
    // Si el usuario recién se registra en la app, detectarlo pronto
    const poll = setInterval(() => {
      refreshSocioId();
    }, 5000);
    return () => clearInterval(poll);
  }, [refreshSocioId]);

  const stopVibration = useCallback(() => {
    if (Platform.OS !== 'web') {
      try {
        Vibration.cancel();
      } catch {
        // Ignorar
      }
    }
  }, []);

  const cleanupRoom = useCallback(async () => {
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

  const closeOverlay = useCallback(async () => {
    await cleanupRoom();
    setActiveCall(null);
    setPhase('entrante');
    setErrorMessage(null);
    setIsMuted(false);
    setSpeakerOn(true);
    setElapsedSeconds(0);
    setRemoteSpeaking(false);
    dismissingRef.current = false;
  }, [cleanupRoom]);

  // Consultar si hay una llamada entrante reciente (útil al abrir desde Push, volver al frente o respaldo si cae Realtime)
  const checkIncomingCalls = useCallback(
    async (explicitCallId?: string | null) => {
      const currentSocioId = socioId || (await refreshSocioId());
      if (!currentSocioId) return;
      if (activeCallRef.current && (phaseRef.current === 'activa' || phaseRef.current === 'conectando')) {
        return;
      }

      try {
        // Ventana amplia de 5 minutos para tolerar pequeñas diferencias de reloj en el dispositivo
        const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000).toISOString();
        let query = supabase
          .from('llamadas_voz')
          .select('*')
          .eq('socio_id', currentSocioId)
          .eq('estado', 'llamando')
          .order('created_at', { ascending: false })
          .limit(1);

        if (explicitCallId) {
          query = query.eq('id', explicitCallId);
        } else {
          query = query.gte('created_at', fiveMinutesAgo);
        }

        const { data } = await query;
        if (data && data.length > 0) {
          const incoming = data[0] as LlamadaVozRow;
          if (activeCallRef.current?.id !== incoming.id) {
            setActiveCall(incoming);
            setPhase('entrante');
            setErrorMessage(null);
            setElapsedSeconds(0);
          }
        } else if (
          !explicitCallId &&
          activeCallRef.current &&
          phaseRef.current === 'entrante'
        ) {
          // Si la llamada entrante dejó de estar en 'llamando' (ej. el cuartelero cortó) y Realtime se perdió, cerrar
          const { data: currentRow } = await supabase
            .from('llamadas_voz')
            .select('estado')
            .eq('id', activeCallRef.current.id)
            .maybeSingle();
          if (currentRow && currentRow.estado !== 'llamando') {
            closeOverlay();
          }
        }
      } catch (e) {
        console.warn('[VoiceCallOverlay] Error revisando llamadas entrantes:', e);
      } finally {
        if (explicitCallId && onPendingHandledRef.current) {
          onPendingHandledRef.current();
        }
      }
    },
    [socioId, refreshSocioId, closeOverlay]
  );

  // Reaccionar cuando llega o el usuario toca una notificación Push de llamada
  useEffect(() => {
    if (pendingCallId) {
      checkIncomingCalls(pendingCallId);
    }
  }, [pendingCallId, checkIncomingCalls]);

  // Revisar llamadas pendientes al volver a primer plano + respaldo cada 2.5s mientras está en primer plano
  useEffect(() => {
    if (!socioId) return;

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        checkIncomingCalls();
      }
    });

    const fallbackPoll = setInterval(() => {
      if (AppState.currentState === 'active') {
        checkIncomingCalls();
      }
    }, 2500);

    return () => {
      sub.remove();
      clearInterval(fallbackPoll);
    };
  }, [socioId, checkIncomingCalls]);

  // Suscripción en tiempo real a llamadas_voz sin filtro de servidor (patrón probado en index.tsx)
  useEffect(() => {
    if (!socioId) return;

    // Verificar si ya hay una llamada activa al montar
    checkIncomingCalls();

    const channel = supabase
      .channel(`voice_calls_socio_${socioId}_${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'llamadas_voz',
        },
        (payload) => {
          const row = payload.new as LlamadaVozRow | undefined;
          if (!row || String(row.socio_id) !== String(socioId)) return;

          if (payload.eventType === 'INSERT' && row.estado === 'llamando') {
            setActiveCall(row);
            setPhase('entrante');
            setErrorMessage(null);
            setElapsedSeconds(0);
            return;
          }

          if (payload.eventType === 'UPDATE' && activeCallRef.current?.id === row.id) {
            if (
              row.estado === 'finalizada' ||
              row.estado === 'sin_respuesta' ||
              row.estado === 'rechazada'
            ) {
              if (!dismissingRef.current) {
                dismissingRef.current = true;
                closeOverlay();
              }
            }
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [socioId, checkIncomingCalls, closeOverlay]);

  // Vibración continua mientras suena la llamada entrante
  useEffect(() => {
    if (activeCall && phase === 'entrante' && Platform.OS !== 'web') {
      Vibration.vibrate([0, 600, 400], true);
      return () => stopVibration();
    }
    stopVibration();
  }, [activeCall, phase, stopVibration]);

  // Cronómetro de duración mientras está en llamada
  useEffect(() => {
    if (!activeCall || phase !== 'activa') return;
    const timer = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [activeCall, phase]);

  // Limpieza al desmontar
  useEffect(() => {
    return () => {
      cleanupRoom();
    };
  }, [cleanupRoom]);

  const handleAcceptCall = async () => {
    const call = activeCallRef.current;
    const currentSocioId = socioId || (await refreshSocioId());
    if (!call || !currentSocioId) return;

    stopVibration();
    setPhase('conectando');
    setErrorMessage(null);

    try {
      if (Platform.OS !== 'web') {
        const lkReady = initLiveKitGlobals();
        if (!lkReady) {
          throw new Error(
            'El módulo de voz en vivo requiere la versión instalada de la app (no disponible en Expo Go).'
          );
        }
      }

      const hasMic = await ensureMicrophonePermission();
      if (!hasMic) {
        throw new Error(
          'Permiso de micrófono denegado. Habilitalo en la configuración del teléfono para hablar con el cuartel.'
        );
      }

      // Obtener nombre del socio (opcional) para mostrar en la sala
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

      // Solicitar token de LiveKit al backend (soporta emergencia con alertaId o llamada directa con callId)
      const res = await fetch(`${API_BASE_URL}/api/voice/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alertaId: call.alerta_id || undefined,
          callId: call.id,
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

      // Iniciar sesión de audio nativa (altavoz encendido por defecto para emergencias)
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
        if (!dismissingRef.current && phaseRef.current === 'activa') {
          dismissingRef.current = true;
          supabase
            .from('llamadas_voz')
            .update({ estado: 'finalizada', ended_at: new Date().toISOString() })
            .eq('id', call.id);
          closeOverlay();
        }
      });

      room.on(RoomEvent.Disconnected, () => {
        if (!dismissingRef.current && phaseRef.current === 'activa') {
          dismissingRef.current = true;
          closeOverlay();
        }
      });

      await room.connect(tokenData.wsUrl, tokenData.token);
      await room.localParticipant.setMicrophoneEnabled(true);
      // Reforzar altavoz tras conectar WebRTC (algunos Android resetean la ruta al abrir el peer)
      await setVoiceSpeakerEnabled(true);

      // Notificar al cuartelero que ya atendimos
      await supabase
        .from('llamadas_voz')
        .update({ estado: 'activa' })
        .eq('id', call.id);

      setIsMuted(false);
      setElapsedSeconds(0);
      setPhase('activa');
    } catch (err: any) {
      console.error('[VoiceCallOverlay] Error conectando llamada:', err);
      await cleanupRoom();
      setPhase('error');
      setErrorMessage(
        err?.message ||
          'No se pudo establecer el audio en vivo. Podés llamar al 100 o 911.'
      );
    }
  };

  const handleRejectCall = async () => {
    const call = activeCallRef.current;
    if (dismissingRef.current) return;
    dismissingRef.current = true;

    stopVibration();
    if (call) {
      await supabase
        .from('llamadas_voz')
        .update({ estado: 'rechazada', ended_at: new Date().toISOString() })
        .eq('id', call.id);
    }
    await closeOverlay();
  };

  const handleHangUp = async () => {
    const call = activeCallRef.current;
    if (dismissingRef.current) return;
    dismissingRef.current = true;

    if (call) {
      await supabase
        .from('llamadas_voz')
        .update({ estado: 'finalizada', ended_at: new Date().toISOString() })
        .eq('id', call.id);
    }
    await closeOverlay();
  };

  const handleToggleMute = async () => {
    const room = roomRef.current;
    if (!room) return;
    try {
      const nextMuted = !isMuted;
      await room.localParticipant.setMicrophoneEnabled(!nextMuted);
      setIsMuted(nextMuted);
    } catch (e) {
      console.warn('[VoiceCallOverlay] Error cambiando micrófono:', e);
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

  // Interceptar botón Atrás en Android mientras el overlay de llamada está abierto
  useEffect(() => {
    if (!activeCall || Platform.OS !== 'android') return;
    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (phaseRef.current === 'error') {
        closeOverlay();
      }
      return true;
    });
    return () => backSub.remove();
  }, [activeCall, closeOverlay]);

  if (!activeCall) return null;

  return (
    <View
      style={[
        styles.fullscreenOverlay,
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
                : phase === 'conectando'
                  ? 'CONECTANDO AUDIO SEGURO...'
                  : phase === 'error'
                    ? 'NO SE PUDO CONECTAR'
                    : activeCall.alerta_id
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
              : phase === 'conectando'
                ? 'Conectando...'
                : phase === 'error'
                  ? 'Error de comunicación'
                  : 'EL CUARTEL TE ESTÁ LLAMANDO'}
          </Text>

          {phase === 'entrante' && (
            <Text style={styles.subtitle}>
              Tocá ATENDER para hablar en vivo con el cuartelero y brindarle detalles de tu emergencia.
            </Text>
          )}

          {phase === 'conectando' && (
            <View style={{ marginTop: 24, alignItems: 'center' }}>
              <ActivityIndicator size="large" color="#34d399" />
              <Text style={[styles.subtitle, { marginTop: 14 }]}>
                Abriendo canal de voz en vivo...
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

          {phase === 'error' && (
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

          {(phase === 'conectando' || phase === 'error') && (
            <TouchableOpacity
              style={styles.hangupButton}
              activeOpacity={0.85}
              onPress={phase === 'error' ? closeOverlay : handleHangUp}
            >
              <Text style={styles.hangupButtonText}>
                {phase === 'error' ? 'CERRAR' : 'CANCELAR'}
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
  fullscreenOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 99999,
    elevation: 99999,
  },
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
