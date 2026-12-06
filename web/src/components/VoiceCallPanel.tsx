'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import {
  Phone,
  PhoneOff,
  Mic,
  MicOff,
  Volume2,
  Loader2,
  AlertCircle,
  X,
} from 'lucide-react';
import {
  Room,
  RoomEvent,
  Track,
  RemoteTrack,
  RemoteParticipant,
  Participant,
} from 'livekit-client';
import { supabase } from '@/lib/supabase';

export interface VoiceCallTarget {
  alertaId?: string | null;
  socioId: string;
  vecinoNombre: string;
  vecinoTelefono: string;
  vecinoDireccion: string;
}

interface VoiceCallPanelProps {
  target: VoiceCallTarget;
  operadorNombre?: string;
  onClose: () => void;
}

type CallUiState =
  | 'iniciando'
  | 'llamando'
  | 'activa'
  | 'rechazada'
  | 'sin_respuesta'
  | 'finalizada'
  | 'error';

const RING_TIMEOUT_SECONDS = 45;

export default function VoiceCallPanel({
  target,
  operadorNombre,
  onClose,
}: VoiceCallPanelProps) {
  const [status, setStatus] = useState<CallUiState>('iniciando');
  const [statusMessage, setStatusMessage] = useState('Preparando sala segura de voz...');
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [ringCountdown, setRingCountdown] = useState(RING_TIMEOUT_SECONDS);
  const [remoteSpeaking, setRemoteSpeaking] = useState(false);
  const [localSpeaking, setLocalSpeaking] = useState(false);

  const roomRef = useRef<Room | null>(null);
  const callIdRef = useRef<string | null>(null);
  const audioContainerRef = useRef<HTMLDivElement | null>(null);
  const ringbackRef = useRef<{ stop: () => void } | null>(null);
  const cleanedUpRef = useRef(false);
  const statusRef = useRef<CallUiState>('iniciando');

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Tono sutil de espera mientras llama al vecino
  const startRingbackTone = useCallback(() => {
    if (typeof window === 'undefined' || ringbackRef.current) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      let stopped = false;
      let timer: ReturnType<typeof setInterval> | null = null;

      const beep = () => {
        if (stopped) return;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(425, ctx.currentTime);
        gain.gain.setValueAtTime(0.06, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.9);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.95);
      };

      beep();
      timer = setInterval(beep, 3000);

      ringbackRef.current = {
        stop: () => {
          stopped = true;
          if (timer) clearInterval(timer);
          ctx.close().catch(() => {});
          ringbackRef.current = null;
        },
      };
    } catch {
      // Ignorar si el navegador bloquea el tono de espera
    }
  }, []);

  const stopRingbackTone = useCallback(() => {
    if (ringbackRef.current) {
      ringbackRef.current.stop();
    }
  }, []);

  const updateCallRowStatus = useCallback(
    async (
      nextEstado: 'activa' | 'rechazada' | 'finalizada' | 'sin_respuesta'
    ) => {
      if (!callIdRef.current) return;
      const payload: Record<string, any> = { estado: nextEstado };
      if (nextEstado !== 'activa') {
        payload.ended_at = new Date().toISOString();
      }
      await supabase
        .from('llamadas_voz')
        .update(payload)
        .eq('id', callIdRef.current);
    },
    []
  );

  const disconnectRoom = useCallback(async () => {
    stopRingbackTone();
    if (roomRef.current) {
      try {
        await roomRef.current.disconnect();
      } catch {
        // Ignorar errores al desconectar
      }
      roomRef.current = null;
    }
    if (audioContainerRef.current) {
      audioContainerRef.current.innerHTML = '';
    }
  }, [stopRingbackTone]);

  const handleHangUp = useCallback(async () => {
    if (cleanedUpRef.current) {
      onClose();
      return;
    }
    cleanedUpRef.current = true;
    const prev = statusRef.current;
    if (prev === 'iniciando' || prev === 'llamando' || prev === 'activa') {
      await updateCallRowStatus('finalizada');
    }
    await disconnectRoom();
    setStatus('finalizada');
    setStatusMessage('Llamada finalizada.');
    onClose();
  }, [disconnectRoom, onClose, updateCallRowStatus]);

  const toggleMute = async () => {
    const room = roomRef.current;
    if (!room) return;
    try {
      const nextMuted = !isMuted;
      await room.localParticipant.setMicrophoneEnabled(!nextMuted);
      setIsMuted(nextMuted);
    } catch (e) {
      console.error('Error cambiando estado del micrófono:', e);
    }
  };

  // Cronómetro cuando la llamada está activa
  useEffect(() => {
    if (status !== 'activa') return;
    const interval = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [status]);

  // Cuenta regresiva de espera mientras llama al vecino
  useEffect(() => {
    if (status !== 'llamando') return;
    setRingCountdown(RING_TIMEOUT_SECONDS);
    const interval = setInterval(() => {
      setRingCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          updateCallRowStatus('sin_respuesta');
          disconnectRoom();
          setStatus('sin_respuesta');
          setStatusMessage('El vecino no atendió en la app.');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [status, disconnectRoom, updateCallRowStatus]);

  // Flujo principal: crear llamada -> token LiveKit -> conectar sala -> push + Realtime
  useEffect(() => {
    let cancelled = false;
    let realtimeChannel: any = null;

    const startCall = async () => {
      try {
        setStatus('iniciando');
        setStatusMessage('Solicitando acceso al micrófono y sala segura...');
        setErrorDetail(null);

        // 1. Pedir token al servidor Next.js (emergencia con alertaId o llamada directa desde Padrón)
        const tokenRes = await fetch('/api/voice/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            alertaId: target.alertaId || undefined,
            socioId: target.socioId,
            direct: !target.alertaId,
            role: 'cuartelero',
            displayName: operadorNombre || 'Cuartel Bomberos Verónica',
          }),
        });

        const tokenData = await tokenRes.json();
        if (!tokenRes.ok) {
          throw new Error(tokenData?.error || 'No se pudo generar el token de voz.');
        }

        if (cancelled) return;

        // 2. Finalizar cualquier llamada previa colgada para esta misma alerta o socio
        const cleanupQuery = supabase
          .from('llamadas_voz')
          .update({ estado: 'finalizada', ended_at: new Date().toISOString() })
          .in('estado', ['llamando', 'activa']);

        if (target.alertaId) {
          await cleanupQuery.eq('alerta_id', target.alertaId);
        } else {
          await cleanupQuery.eq('socio_id', target.socioId);
        }

        // 3. Registrar la nueva llamada en Supabase (dispara Realtime en la app del vecino)
        const { data: callRow, error: insertError } = await supabase
          .from('llamadas_voz')
          .insert({
            alerta_id: target.alertaId || null,
            socio_id: target.socioId,
            room_name: tokenData.roomName,
            estado: 'llamando',
            iniciada_por: operadorNombre || 'Cuartelero',
          })
          .select('id')
          .single();

        if (insertError || !callRow) {
          throw new Error(
            insertError?.message ||
              'No se pudo registrar la llamada en Supabase. Verificá que la tabla llamadas_voz esté creada.'
          );
        }

        callIdRef.current = callRow.id;
        if (cancelled) return;

        // 4. Conectar la consola del cuartelero a LiveKit (solo audio)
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

        room.on(
          RoomEvent.TrackSubscribed,
          (track: RemoteTrack, _pub, _participant: RemoteParticipant) => {
            if (track.kind === Track.Kind.Audio && audioContainerRef.current) {
              const audioEl = track.attach() as HTMLAudioElement;
              audioEl.autoplay = true;
              audioEl.setAttribute('playsinline', 'true');
              audioContainerRef.current.appendChild(audioEl);
              audioEl.play().catch(() => {});
            }
          }
        );

        room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
          track.detach().forEach((el) => el.remove());
        });

        room.on(RoomEvent.ParticipantConnected, () => {
          stopRingbackTone();
          setStatus('activa');
          setStatusMessage('Comunicación de voz en vivo con el vecino');
        });

        room.on(RoomEvent.ParticipantDisconnected, () => {
          if (statusRef.current === 'activa') {
            updateCallRowStatus('finalizada');
            disconnectRoom();
            setStatus('finalizada');
            setStatusMessage('El vecino finalizó la llamada.');
          }
        });

        room.on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
          const localId = room.localParticipant?.identity;
          setLocalSpeaking(speakers.some((s) => s.identity === localId));
          setRemoteSpeaking(speakers.some((s) => s.identity !== localId));
        });

        await room.connect(tokenData.wsUrl, tokenData.token);
        await room.localParticipant.setMicrophoneEnabled(true);

        if (cancelled) {
          await disconnectRoom();
          return;
        }

        // 5. Suscribirse a cambios de estado de la llamada en Supabase Realtime
        realtimeChannel = supabase
          .channel(`llamada_voz_${callRow.id}`)
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'llamadas_voz',
              filter: `id=eq.${callRow.id}`,
            },
            (payload) => {
              const nuevoEstado = payload.new?.estado as CallUiState | undefined;
              if (!nuevoEstado) return;
              if (nuevoEstado === 'activa') {
                stopRingbackTone();
                setStatus('activa');
                setStatusMessage('Comunicación de voz en vivo con el vecino');
              } else if (nuevoEstado === 'rechazada') {
                disconnectRoom();
                setStatus('rechazada');
                setStatusMessage('El vecino rechazó la llamada en la app.');
              } else if (nuevoEstado === 'finalizada') {
                disconnectRoom();
                setStatus('finalizada');
                setStatusMessage('Llamada finalizada.');
              }
            }
          )
          .subscribe();

        // 6. Enviar Push de alta prioridad al vecino por si minimizó la app
        try {
          const { data: socioData } = await supabase
            .from('socios')
            .select('push_token')
            .eq('id', target.socioId)
            .maybeSingle();

          if (socioData?.push_token) {
            await fetch('/api/push', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify([
                {
                  to: socioData.push_token,
                  title: '📞 EL CUARTEL TE ESTÁ LLAMANDO',
                  body: 'Tocá aquí para hablar en vivo con el cuartelero.',
                  priority: 'high',
                  data: {
                    type: 'voice_call',
                    callId: callRow.id,
                    alertaId: target.alertaId || null,
                    url: `/llamada?callId=${callRow.id}`,
                  },
                },
              ]),
            });
          }
        } catch (pushErr) {
          console.warn('No se pudo enviar push de llamada entrante:', pushErr);
        }

        // Si el vecino ya estaba en sala (reconexión rápida)
        if (room.remoteParticipants.size > 0) {
          setStatus('activa');
          setStatusMessage('Comunicación de voz en vivo con el vecino');
        } else {
          setStatus('llamando');
          setStatusMessage('Llamando a la app del vecino...');
          startRingbackTone();
        }
      } catch (err: any) {
        console.error('Error iniciando llamada de voz:', err);
        await disconnectRoom();
        if (!cancelled) {
          setStatus('error');
          setStatusMessage('No se pudo iniciar la llamada por app.');
          setErrorDetail(
            err?.name === 'NotAllowedError'
              ? 'El navegador bloqueó el acceso al micrófono. Habilitalo en el candado de la barra de direcciones.'
              : err?.message || 'Error inesperado de conexión.'
          );
        }
      }
    };

    startCall();

    const handleBeforeUnload = () => {
      if (callIdRef.current) {
        supabase
          .from('llamadas_voz')
          .update({ estado: 'finalizada', ended_at: new Date().toISOString() })
          .eq('id', callIdRef.current);
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      cancelled = true;
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (realtimeChannel) {
        supabase.removeChannel(realtimeChannel);
      }
      if (!cleanedUpRef.current) {
        cleanedUpRef.current = true;
        if (
          statusRef.current === 'iniciando' ||
          statusRef.current === 'llamando' ||
          statusRef.current === 'activa'
        ) {
          updateCallRowStatus('finalizada');
        }
        disconnectRoom();
      }
    };
  }, [
    target.alertaId,
    target.socioId,
    operadorNombre,
    disconnectRoom,
    startRingbackTone,
    stopRingbackTone,
    updateCallRowStatus,
  ]);

  const formatTime = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60)
      .toString()
      .padStart(2, '0');
    const secs = (totalSeconds % 60).toString().padStart(2, '0');
    return `${mins}:${secs}`;
  };

  const isTerminal =
    status === 'rechazada' ||
    status === 'sin_respuesta' ||
    status === 'finalizada' ||
    status === 'error';

  return (
    <div className="fixed bottom-16 lg:bottom-6 right-4 lg:right-6 z-[2200] w-[calc(100%-2rem)] max-w-sm bg-slate-900 border-2 border-emerald-500/60 rounded-2xl shadow-2xl shadow-black/70 overflow-hidden">
      {/* Contenedor oculto para las pistas de audio remotas de LiveKit */}
      <div ref={audioContainerRef} className="hidden" />

      {/* Cabecera de estado */}
      <div
        className={`px-4 py-3 flex items-center justify-between border-b border-slate-800 ${
          status === 'activa'
            ? 'bg-emerald-950/90'
            : status === 'error' || status === 'rechazada' || status === 'sin_respuesta'
              ? 'bg-red-950/80'
              : 'bg-slate-950'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {status === 'iniciando' || status === 'llamando' ? (
            <Loader2 size={18} className="text-emerald-400 animate-spin shrink-0" />
          ) : status === 'activa' ? (
            <span className="relative flex h-3 w-3 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500" />
            </span>
          ) : (
            <AlertCircle size={18} className="text-red-400 shrink-0" />
          )}
          <div className="truncate">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
              {status === 'activa'
                ? `EN VIVO • ${formatTime(elapsedSeconds)}`
                : status === 'llamando'
                  ? `LLAMANDO (${ringCountdown}s)`
                  : 'COMUNICACIÓN POR APP'}
            </p>
            <p className="text-sm font-bold text-white truncate">
              {target.vecinoNombre}
            </p>
          </div>
        </div>

        <button
          onClick={handleHangUp}
          className="text-slate-400 hover:text-white p-1 rounded-lg transition-colors"
          title="Cerrar panel de llamada"
        >
          <X size={18} />
        </button>
      </div>

      {/* Cuerpo */}
      <div className="p-4 space-y-3">
        <p className="text-xs text-slate-300">{statusMessage}</p>

        {errorDetail && (
          <div className="text-xs text-red-300 bg-red-950/50 border border-red-500/30 rounded-lg p-2.5">
            {errorDetail}
          </div>
        )}

        {/* Indicadores de voz en vivo */}
        {status === 'activa' && (
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div
              className={`rounded-lg px-3 py-2 border flex items-center gap-2 transition-colors ${
                remoteSpeaking
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                  : 'bg-slate-950 border-slate-800 text-slate-400'
              }`}
            >
              <Volume2 size={14} className={remoteSpeaking ? 'animate-pulse text-emerald-400' : ''} />
              <span className="truncate">Vecino {remoteSpeaking ? 'hablando' : 'en línea'}</span>
            </div>
            <div
              className={`rounded-lg px-3 py-2 border flex items-center gap-2 transition-colors ${
                isMuted
                  ? 'bg-amber-950/50 border-amber-500/40 text-amber-300'
                  : localSpeaking
                    ? 'bg-blue-500/20 border-blue-400 text-blue-200'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
              }`}
            >
              {isMuted ? <MicOff size={14} /> : <Mic size={14} className={localSpeaking ? 'animate-pulse text-blue-400' : ''} />}
              <span className="truncate">{isMuted ? 'Silenciado' : 'Tu mic activo'}</span>
            </div>
          </div>
        )}

        {/* Controles */}
        {!isTerminal ? (
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={toggleMute}
              disabled={status === 'iniciando'}
              className={`flex-1 py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 border transition-colors ${
                isMuted
                  ? 'bg-amber-600/25 hover:bg-amber-600/35 text-amber-200 border-amber-500/50'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
              }`}
            >
              {isMuted ? <MicOff size={15} /> : <Mic size={15} />}
              {isMuted ? 'ACTIVAR MIC' : 'SILENCIAR'}
            </button>

            <button
              type="button"
              onClick={handleHangUp}
              className="flex-1 bg-red-600 hover:bg-red-500 text-white font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-red-900/40 transition-colors"
            >
              <PhoneOff size={15} />
              CORTAR
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 pt-1">
            {target.vecinoTelefono && target.vecinoTelefono !== 'N/A' && (
              <a
                href={`tel:${target.vecinoTelefono}`}
                className="flex-1 bg-blue-600 hover:bg-blue-500 text-white font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors"
              >
                <Phone size={14} />
                Llamar tel: {target.vecinoTelefono}
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold py-2.5 px-4 rounded-xl text-xs border border-slate-700 transition-colors"
            >
              Cerrar
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
