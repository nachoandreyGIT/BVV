import { NextResponse } from 'next/server';
import { AccessToken } from 'livekit-server-sdk';
import { supabase } from '@/lib/supabase';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

interface VoiceTokenRequest {
  alertaId?: string | null;
  callId?: string | null;
  direct?: boolean;
  role?: 'cuartelero' | 'vecino';
  socioId?: string;
  displayName?: string;
}

export async function POST(req: Request) {
  try {
    const livekitUrl = process.env.LIVEKIT_URL;
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;

    if (!livekitUrl || !apiKey || !apiSecret) {
      return NextResponse.json(
        {
          error:
            'El servicio de voz LiveKit todavía no está configurado en el servidor (faltan LIVEKIT_URL, LIVEKIT_API_KEY o LIVEKIT_API_SECRET).',
        },
        { status: 503, headers: CORS_HEADERS }
      );
    }

    const body = (await req.json()) as VoiceTokenRequest;
    const { alertaId, callId, direct, role, socioId, displayName } = body;

    if (!role || (role !== 'cuartelero' && role !== 'vecino')) {
      return NextResponse.json(
        { error: 'Parámetros inválidos. Se requiere role ("cuartelero" o "vecino").' },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    let roomName = '';

    if (alertaId) {
      // MODO 1: Llamada asociada a una alerta de emergencia
      const { data: alerta, error: alertaError } = await supabase
        .from('alertas')
        .select('id, socio_id, estado')
        .eq('id', alertaId)
        .maybeSingle();

      if (alertaError || !alerta) {
        return NextResponse.json(
          { error: 'La alerta solicitada no existe.' },
          { status: 404, headers: CORS_HEADERS }
        );
      }

      if (alerta.estado === 'Cerrado') {
        return NextResponse.json(
          { error: 'La alerta ya se encuentra cerrada.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      if (role === 'vecino') {
        if (!socioId || String(alerta.socio_id) !== String(socioId)) {
          return NextResponse.json(
            { error: 'No autorizado para unirse a esta sala de emergencia.' },
            { status: 403, headers: CORS_HEADERS }
          );
        }
      }

      roomName = `alerta-${alerta.id}`;
    } else if (role === 'cuartelero' && direct && socioId) {
      // MODO 2A: Llamada directa desde el Padrón iniciada por el cuartelero/admin
      const { data: socio, error: socioError } = await supabase
        .from('socios')
        .select('id')
        .eq('id', socioId)
        .maybeSingle();

      if (socioError || !socio) {
        return NextResponse.json(
          { error: 'El vecino/socio seleccionado no existe.' },
          { status: 404, headers: CORS_HEADERS }
        );
      }

      roomName = `directo-${socio.id}-${Date.now()}`;
    } else if (callId) {
      // MODO 2B: Vecino (o cuartelero) uniéndose a una llamada directa registrada en llamadas_voz
      const { data: llamada, error: callError } = await supabase
        .from('llamadas_voz')
        .select('id, socio_id, room_name, estado')
        .eq('id', callId)
        .maybeSingle();

      if (callError || !llamada) {
        return NextResponse.json(
          { error: 'La llamada solicitada no existe.' },
          { status: 404, headers: CORS_HEADERS }
        );
      }

      if (llamada.estado !== 'llamando' && llamada.estado !== 'activa') {
        return NextResponse.json(
          { error: 'La llamada ya finalizó.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      if (role === 'vecino') {
        if (!socioId || String(llamada.socio_id) !== String(socioId)) {
          return NextResponse.json(
            { error: 'No autorizado para unirse a esta llamada.' },
            { status: 403, headers: CORS_HEADERS }
          );
        }
      }

      roomName = llamada.room_name;
    } else {
      return NextResponse.json(
        { error: 'Parámetros inválidos. Se requiere alertaId, callId o llamada directa con socioId.' },
        { status: 400, headers: CORS_HEADERS }
      );
    }
    const safeName = (displayName || '').trim().slice(0, 60);
    const identity =
      role === 'cuartelero'
        ? `cuartelero-${Date.now()}`
        : `vecino-${socioId}`;
    const participantName =
      role === 'cuartelero'
        ? safeName || 'Cuartel Bomberos Verónica'
        : safeName || 'Vecino';

    const at = new AccessToken(apiKey, apiSecret, {
      identity,
      name: participantName,
      ttl: '30m',
    });

    at.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });

    const token = await at.toJwt();

    return NextResponse.json(
      {
        token,
        wsUrl: livekitUrl,
        roomName,
        identity,
      },
      { status: 200, headers: CORS_HEADERS }
    );
  } catch (error: any) {
    console.error('Error generando token de LiveKit:', error);
    return NextResponse.json(
      { error: error?.message || 'Error interno al inicializar llamada de voz.' },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
