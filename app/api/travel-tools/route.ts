import { NextRequest } from 'next/server';
import { handle } from '@/lib/travel/http';
export async function POST(request: NextRequest) { return handle(request, 'tool'); }
