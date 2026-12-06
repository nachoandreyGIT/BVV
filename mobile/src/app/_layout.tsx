import 'react-native-gesture-handler';
import '../lib/initLiveKit';
import { Stack, router, ErrorBoundaryProps } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState, useCallback } from 'react';
import * as Notifications from 'expo-notifications';
import { setupNotificationChannels } from '../lib/notificationSounds';
import VoiceCallOverlay from '../components/VoiceCallOverlay';

SplashScreen.preventAutoHideAsync().catch(() => {});

export function ErrorBoundary(props: ErrorBoundaryProps) {
  return (
    <View style={styles.errorContainer}>
      <Text style={styles.errorTitle}>¡Ups! Algo salió mal</Text>
      <Text style={styles.errorText}>
        La aplicación encontró un error inesperado. Por favor toma una captura de pantalla y envíala a soporte.
      </Text>
      <Text style={styles.errorDetails}>{props.error.message}</Text>
      <Text style={styles.retryText} onPress={props.retry}>Toca aquí para intentar de nuevo</Text>
    </View>
  );
}

export default function RootLayout() {
  const [pendingCallId, setPendingCallId] = useState<string | null>(null);
  const handlePendingCallHandled = useCallback(() => setPendingCallId(null), []);

  useEffect(() => {
    // Escondemos el splash después de que se monte el layout
    SplashScreen.hideAsync().catch(() => {});

    let responseSub: Notifications.EventSubscription | null = null;
    let receivedSub: Notifications.EventSubscription | null = null;

    if (Platform.OS !== 'web') {
      setupNotificationChannels().catch(() => {});

      const extractCallId = (data: Record<string, any> | undefined): string | null => {
        if (!data) return null;
        if (data.type === 'voice_call' && typeof data.callId === 'string' && data.callId) {
          return data.callId;
        }
        const url = data.url as string | undefined;
        if (url && typeof url === 'string') {
          const match = url.match(/[?&]callId=([^&]+)/);
          if (match?.[1]) {
            return decodeURIComponent(match[1]);
          }
        }
        return null;
      };

      const handleNotificationData = (
        data: Record<string, any> | undefined,
        allowNavigation: boolean
      ) => {
        if (!data) return;
        const callId = extractCallId(data);
        if (callId) {
          setPendingCallId(callId);
          return;
        }
        if (!allowNavigation) return;
        const url = data.url as string | undefined;
        if (url && typeof url === 'string' && url.startsWith('/')) {
          setTimeout(() => {
            try {
              router.push(url as any);
            } catch {}
          }, 500);
        }
      };

      // 1. Escuchar recepción de Push con la app ABIERTA en primer plano (abre controles al instante)
      receivedSub = Notifications.addNotificationReceivedListener((notification) => {
        handleNotificationData(
          notification?.request?.content?.data as Record<string, any> | undefined,
          false
        );
      });

      // 2. Apertura en frío tocando la notificación
      Notifications.getLastNotificationResponseAsync()
        .then((response) => {
          if (
            response &&
            response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER
          ) {
            handleNotificationData(
              response.notification?.request?.content?.data as Record<string, any> | undefined,
              true
            );
          }
        })
        .catch(() => {});

      // 3. Usuario toca la notificación con la app en segundo plano
      responseSub = Notifications.addNotificationResponseReceivedListener((response) => {
        if (response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) {
          handleNotificationData(
            response.notification?.request?.content?.data as Record<string, any> | undefined,
            true
          );
        }
      });
    }

    return () => {
      if (receivedSub) {
        receivedSub.remove();
      }
      if (responseSub) {
        responseSub.remove();
      }
    };
  }, []);

  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false }} />
        <VoiceCallOverlay
          pendingCallId={pendingCallId}
          onPendingCallHandled={handlePendingCallHandled}
        />
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  errorContainer: {
    flex: 1,
    backgroundColor: '#000',
    padding: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorTitle: {
    color: '#FF4444',
    fontSize: 24,
    fontWeight: 'bold',
    marginBottom: 16,
    textAlign: 'center',
  },
  errorText: {
    color: '#fff',
    fontSize: 16,
    textAlign: 'center',
    marginBottom: 16,
  },
  errorDetails: {
    color: '#888',
    fontSize: 12,
    textAlign: 'center',
    marginBottom: 24,
  },
  retryText: {
    color: '#208AEF',
    fontSize: 18,
    fontWeight: 'bold',
    padding: 12,
  }
});
