import { Platform, PermissionsAndroid } from 'react-native';

let globalsRegistered = false;

/**
 * Registra los bindings nativos de WebRTC de LiveKit en iOS y Android.
 * Es seguro llamarlo en cualquier entorno (en Web o Expo Go sin módulo nativo no lanza error).
 */
export function initLiveKitGlobals(): boolean {
  if (Platform.OS === 'web') return false;
  if (globalsRegistered) return true;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const lk = require('@livekit/react-native');
    if (typeof lk?.registerGlobals === 'function') {
      lk.registerGlobals();
      globalsRegistered = true;
      return true;
    }
  } catch (e) {
    console.warn('[LiveKit] Módulo nativo no disponible (Expo Go / Web):', e);
  }
  return false;
}

/**
 * Solicita permiso de micrófono en tiempo de ejecución (Android).
 * En iOS el sistema muestra el prompt de NSMicrophoneUsageDescription automáticamente al publicar audio.
 */
export async function ensureMicrophonePermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;

  try {
    const granted = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      {
        title: 'Permiso de Micrófono — Bomberos BVV',
        message:
          'Bomberos Voluntarios de Verónica necesita acceso al micrófono para que puedas hablar en vivo con el cuartelero.',
        buttonPositive: 'Permitir',
        buttonNegative: 'Cancelar',
      }
    );
    return granted === PermissionsAndroid.RESULTS.GRANTED;
  } catch (e) {
    console.warn('[LiveKit] Error solicitando permiso de micrófono:', e);
    return false;
  }
}

/**
 * Configura e inicia la sesión de audio nativa para llamada de voz (altavoz activado por defecto).
 */
export async function startVoiceAudioSession(speakerOn = true): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const lk = require('@livekit/react-native');
    const AudioSession = lk?.AudioSession;
    if (!AudioSession) return;

    if (typeof AudioSession.configureAudio === 'function') {
      await AudioSession.configureAudio({
        android: {
          preferredOutputList: speakerOn
            ? ['speaker', 'bluetooth', 'headset', 'earpiece']
            : ['earpiece', 'bluetooth', 'headset', 'speaker'],
          audioTypeOptions: lk.AndroidAudioTypePresets?.communication,
        },
        ios: {
          defaultOutput: speakerOn ? 'speaker' : 'earpiece',
        },
      });
    }

    await AudioSession.startAudioSession();

    if (Platform.OS === 'ios' && typeof AudioSession.selectAudioOutput === 'function') {
      await AudioSession.selectAudioOutput(speakerOn ? 'force_speaker' : 'default').catch(() => {});
    } else if (Platform.OS === 'android' && typeof AudioSession.selectAudioOutput === 'function') {
      await AudioSession.selectAudioOutput(speakerOn ? 'speaker' : 'earpiece').catch(() => {});
    }
  } catch (e) {
    console.warn('[LiveKit] Error iniciando AudioSession:', e);
  }
}

/**
 * Cambia entre altavoz y auricular durante una llamada activa.
 */
export async function setVoiceSpeakerEnabled(speakerOn: boolean): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const lk = require('@livekit/react-native');
    const AudioSession = lk?.AudioSession;
    if (!AudioSession) return;

    if (Platform.OS === 'ios' && typeof AudioSession.selectAudioOutput === 'function') {
      await AudioSession.selectAudioOutput(speakerOn ? 'force_speaker' : 'default');
    } else if (Platform.OS === 'android' && typeof AudioSession.selectAudioOutput === 'function') {
      await AudioSession.selectAudioOutput(speakerOn ? 'speaker' : 'earpiece');
    }
  } catch (e) {
    console.warn('[LiveKit] Error cambiando salida de audio:', e);
  }
}

/**
 * Detiene y libera la sesión de audio nativa al finalizar la llamada.
 */
export async function stopVoiceAudioSession(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const lk = require('@livekit/react-native');
    if (typeof lk?.AudioSession?.stopAudioSession === 'function') {
      await lk.AudioSession.stopAudioSession();
    }
  } catch (e) {
    console.warn('[LiveKit] Error deteniendo AudioSession:', e);
  }
}
