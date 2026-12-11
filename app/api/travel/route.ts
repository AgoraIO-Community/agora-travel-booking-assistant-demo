import { NextRequest } from 'next/server';
import { handle } from '@/lib/travel/http';
export async function GET(request: NextRequest) { return handle(request, 'browser'); }
export async function POST(request: NextRequest) { return handle(request, 'browser'); }
