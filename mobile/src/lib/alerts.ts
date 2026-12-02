import { Alert, Platform } from 'react-native';

/**
 * Muestra un diálogo de alerta nativo multiplataforma.
 * En iOS y Android utiliza Alert.alert con título institucional; en Web utiliza window.alert.
 */
export function showAlert(message: string, title = 'Bomberos BVV'): void {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
      window.alert(`${title}\n\n${message}`);
    }
    return;
  }
  Alert.alert(title, message, [{ text: 'Aceptar' }]);
}
