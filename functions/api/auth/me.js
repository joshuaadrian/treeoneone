import { getSessionUser } from '../../lib/auth.js';
import { jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getSessionUser(env, request);
  return jsonWithCors(request, env, { user });
}
