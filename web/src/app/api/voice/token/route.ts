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
  alertaId?: string;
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
    const { alertaId, role, socioId, displayName } = body;

    if (!alertaId || !role || (role !== 'cuartelero' && role !== 'vecino')) {
      return NextResponse.json(
        { error: 'Parámetros inválidos. Se requiere alertaId y role ("cuartelero" o "vecino").' },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    // Validar que la alerta exista y no haya sido cerrada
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

    // Si solicita el token el vecino, verificar que pertenezca a esa alerta
    if (role === 'vecino') {
      if (!socioId || String(alerta.socio_id) !== String(socioId)) {
        return NextResponse.json(
          { error: 'No autorizado para unirse a esta sala de emergencia.' },
          { status: 403, headers: CORS_HEADERS }
        );
      }
    }

    const roomName = `alerta-${alerta.id}`;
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
