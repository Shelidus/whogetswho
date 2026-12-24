import { createRuntimeReservationApi } from '@/lib/reservations/route-runtime';

export async function POST(request: Request) {
  return createRuntimeReservationApi().createReservation(request);
}
