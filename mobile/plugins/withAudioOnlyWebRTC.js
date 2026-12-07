const { withInfoPlist, withAndroidManifest } = require('expo/config-plugins');

const MIC_PERMISSION_TEXT =
  'Bomberos Voluntarios de Verónica necesita acceso al micrófono para permitirte hablar en vivo con el cuartelero cuando solicitas ayuda en una emergencia.';

const CAMERA_PERMISSION_TEXT =
  'Bomberos Voluntarios de Verónica puede utilizar la cámara en funciones de asistencia visual en vivo con el cuartel ante emergencias (actualmente el canal de llamada utiliza únicamente audio).';

/**
 * Config Plugin de Expo para WebRTC de voz:
 * - Establece descripciones claras en español de NSMicrophoneUsageDescription y
 *   NSCameraUsageDescription en iOS (Apple ITMS-90683 exige NSCameraUsageDescription
 *   porque el binario nativo de WebRTC referencia APIs de cámara aunque solo se use audio).
 * - Elimina android.permission.CAMERA del AndroidManifest ya que Android no lo exige
 *   para llamadas de solo audio, asegurando RECORD_AUDIO y MODIFY_AUDIO_SETTINGS.
 */
function withAudioOnlyWebRTC(config) {
  config = withInfoPlist(config, (modConfig) => {
    modConfig.modResults.NSMicrophoneUsageDescription = MIC_PERMISSION_TEXT;
    modConfig.modResults.NSCameraUsageDescription = CAMERA_PERMISSION_TEXT;
    return modConfig;
  });

  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;

    if (!Array.isArray(manifest['uses-permission'])) {
      manifest['uses-permission'] = [];
    }

    // Quitar permiso de cámara si fue agregado por react-native-webrtc
    manifest['uses-permission'] = manifest['uses-permission'].filter(
      (item) => item?.$?.['android:name'] !== 'android.permission.CAMERA'
    );

    // Asegurar permisos de audio para llamadas VoIP
    const requiredAudioPerms = [
      'android.permission.RECORD_AUDIO',
      'android.permission.MODIFY_AUDIO_SETTINGS',
    ];
    for (const perm of requiredAudioPerms) {
      const exists = manifest['uses-permission'].some(
        (item) => item?.$?.['android:name'] === perm
      );
      if (!exists) {
        manifest['uses-permission'].push({
          $: { 'android:name': perm },
        });
      }
    }

    return modConfig;
  });

  return config;
}

module.exports = withAudioOnlyWebRTC;
