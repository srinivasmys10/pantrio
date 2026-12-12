import { supabase } from "./supabase";

/** The signed-in person's access token (Supabase refreshes an expired one when online), or undefined when signed out. */
export async function accessToken(): Promise<string | undefined> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token;
}
