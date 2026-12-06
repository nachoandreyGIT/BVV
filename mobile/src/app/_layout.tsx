import 'react-native-gesture-handler';
import '../lib/initLiveKit';
import { Stack, router, usePathname, ErrorBoundaryProps } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View, Text, StyleSheet, Platform, AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useRef, useCallback } from 'react';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setupNotificationChannels } from '../lib/notificationSounds';
import { supabase } from '../lib/supabase';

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
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  const lastOpenedCallIdRef = useRef<string | null>(null);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const openCallScreen = useCallback((callId: string, delayMs = 0) => {
    if (!callId) return;
    if (pathnameRef.current === '/llamada' && lastOpenedCallIdRef.current === callId) {
      return;
    }
    if (lastOpenedCallIdRef.current === callId) {
      return;
    }
    lastOpenedCallIdRef.current = callId;

    const navigate = () => {
      try {
        router.push({ pathname: '/llamada', params: { callId } } as any);
      } catch (e) {
        console.warn('[RootLayout] Error navegando a /llamada:', e);
        lastOpenedCallIdRef.current = null;
      }
    };

    if (delayMs > 0) {
      setTimeout(navigate, delayMs);
    } else {
      navigate();
    }
  }, []);

  const checkPendingCalls = useCallback(async () => {
    if (pathnameRef.current === '/llamada') return;
    try {
      const socioId = await AsyncStorage.getItem('socioId');
      if (!socioId) return;

      const fiveMinAgo = new Date(Date.now() - 5 * 60_000).toISOString();
      const { data } = await supabase
        .from('llamadas_voz')
        .select('id, estado')
        .eq('socio_id', socioId)
        .eq('estado', 'llamando')
        .gte('created_at', fiveMinAgo)
        .order('created_at', { ascending: false })
        .limit(1);

      if (data && data.length > 0 && data[0].id) {
        openCallScreen(data[0].id);
      }
    } catch (e) {
      console.warn('[RootLayout] Error verificando llamadas entrantes:', e);
    }
  }, [openCallScreen]);

  // 1. Notificaciones Push (primer plano, segundo plano y apertura en frío)
  useEffect(() => {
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
        allowNavigation: boolean,
        delayMs = 0
      ) => {
        if (!data) return;
        const callId = extractCallId(data);
        if (callId) {
          openCallScreen(callId, delayMs);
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

      // Push recibido con la app abierta -> navega al instante a /llamada
      receivedSub = Notifications.addNotificationReceivedListener((notification) => {
        handleNotificationData(
          notification?.request?.content?.data as Record<string, any> | undefined,
          false,
          0
        );
      });

      // App abierta en frío tocando la notificación
      Notifications.getLastNotificationResponseAsync()
        .then((response) => {
          if (
            response &&
            response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER
          ) {
            handleNotificationData(
              response.notification?.request?.content?.data as Record<string, any> | undefined,
              true,
              450
            );
          }
        })
        .catch(() => {});

      // Usuario toca la notificación con la app en segundo plano
      responseSub = Notifications.addNotificationResponseReceivedListener((response) => {
        if (response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) {
          handleNotificationData(
            response.notification?.request?.content?.data as Record<string, any> | undefined,
            true,
            150
          );
        }
      });
    }

    return () => {
      if (receivedSub) receivedSub.remove();
      if (responseSub) responseSub.remove();
    };
  }, [openCallScreen]);

  // 2. Supabase Realtime + respaldo polling cada 2.5s en primer plano
  useEffect(() => {
    checkPendingCalls();

    const channel = supabase
      .channel(`global_voice_watch_${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'llamadas_voz',
        },
        async (payload) => {
          const row = payload.new as { id?: string; socio_id?: string; estado?: string } | undefined;
          if (!row?.id || row.estado !== 'llamando') return;
          const mySocioId = await AsyncStorage.getItem('socioId');
          if (mySocioId && String(row.socio_id) === String(mySocioId)) {
            openCallScreen(row.id);
          }
        }
      )
      .subscribe();

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        checkPendingCalls();
      }
    });

    const fallbackPoll = setInterval(() => {
      if (AppState.currentState === 'active') {
        checkPendingCalls();
      }
    }, 2500);

    return () => {
      supabase.removeChannel(channel);
      appStateSub.remove();
      clearInterval(fallbackPoll);
    };
  }, [checkPendingCalls, openCallScreen]);

  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen
            name="llamada"
            options={{
              headerShown: false,
              gestureEnabled: false,
              animation: 'slide_from_bottom',
            }}
          />
        </Stack>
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
