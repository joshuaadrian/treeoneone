import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/**
 * Legacy cross-context handoff poll — removed with PIN-only sign-in.
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  return jsonWithCors(request, env, { status: 'gone', message: 'Sign-in handoff is no longer used. Enter your email PIN in the app.' }, 410);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  return errorResponse(request, env, 'Sign-in handoff is no longer used.', 410, { code: 'gone' });
}
