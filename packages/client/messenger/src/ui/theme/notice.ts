/**
 * The transient notice's own measures (OWN-1, C145), read only by the snackbar's
 * Android view in `src/ui/overlays/native`.
 */
export const NOTICE = {
  android: {
    /**
     * Material 3's snackbar keeps this much room around its surface inside its own composable (12 dp), and draws its
     * 6 dp shadow in it. The native view takes no shadow or margin props, so the host is drawn this much wider and
     * taller than the notice and cropped to it: the notice stands exactly on the page's margins and its shadow, which
     * lies in the cropped room, is never seen (T6, T17).
     */
    ring: 12,
  },
} as const;
