const { withInfoPlist, withAndroidManifest } = require('expo/config-plugins');

const MIC_PERMISSION_TEXT =
  'Bomberos Voluntarios de Verónica necesita acceso al micrófono para permitirte hablar en vivo con el cuartelero cuando solicitas ayuda en una emergencia.';

/**
 * Config Plugin de Expo para garantizar una configuración estrictamente SOLO AUDIO:
 * - Establece la descripción en español de NSMicrophoneUsageDescription en iOS.
 * - Elimina NSCameraUsageDescription de Info.plist para evitar rechazos de Apple App Store
 *   por declarar permisos de cámara sin usar video.
 * - Elimina android.permission.CAMERA del AndroidManifest si algún plugin WebRTC lo inyectó,
 *   asegurando además RECORD_AUDIO y MODIFY_AUDIO_SETTINGS.
 */
function withAudioOnlyWebRTC(config) {
  config = withInfoPlist(config, (modConfig) => {
    modConfig.modResults.NSMicrophoneUsageDescription = MIC_PERMISSION_TEXT;
    delete modConfig.modResults.NSCameraUsageDescription;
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
