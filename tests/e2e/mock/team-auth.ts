export const useSupabaseSession = () => ({
  user: {
    is_anonymous: false,
    user_metadata: { full_name: "Alex Morgan" },
    email: "alex@example.invalid",
  },
});
export const createClient = () => ({
  auth: { signOut: () => Promise.resolve({ error: null }) },
});
