import { NextRequest } from 'next/server';
import { handle } from '@/lib/travel/http';
export const maxDuration = 300;
export async function POST(request: NextRequest) { return handle(request, 'tool'); }
