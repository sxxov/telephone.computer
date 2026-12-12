package computer.telephone.media

import android.opengl.EGL14
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.view.Surface

private const val EGL_RECORDABLE_ANDROID = 0x3142
private const val RGB_COMPONENT_BITS = 8

/** Scopes the GL context to the thread feeding the encoder's Surface. */
internal fun <T> useEncoderWindow(
    surface: Surface,
    use: (EncoderWindow) -> T,
): T {
    val display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
    check(display != EGL14.EGL_NO_DISPLAY)
    val versions = IntArray(2)
    check(EGL14.eglInitialize(display, versions, 0, versions, 1))
    try {
        val attributes =
            intArrayOf(
                EGL14.EGL_RED_SIZE,
                RGB_COMPONENT_BITS,
                EGL14.EGL_GREEN_SIZE,
                RGB_COMPONENT_BITS,
                EGL14.EGL_BLUE_SIZE,
                RGB_COMPONENT_BITS,
                EGL14.EGL_RENDERABLE_TYPE,
                EGL14.EGL_OPENGL_ES2_BIT,
                EGL_RECORDABLE_ANDROID,
                EGL14.EGL_TRUE,
                EGL14.EGL_NONE,
            )
        val choices = arrayOfNulls<android.opengl.EGLConfig>(1)
        val count = IntArray(1)
        check(EGL14.eglChooseConfig(display, attributes, 0, choices, 0, choices.size, count, 0) && count[0] > 0)
        val config = checkNotNull(choices[0])
        val options = intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE)
        val context = EGL14.eglCreateContext(display, config, EGL14.EGL_NO_CONTEXT, options, 0)
        check(context != EGL14.EGL_NO_CONTEXT)
        try {
            val window = EGL14.eglCreateWindowSurface(display, config, surface, intArrayOf(EGL14.EGL_NONE), 0)
            check(window != EGL14.EGL_NO_SURFACE)
            try {
                check(EGL14.eglMakeCurrent(display, window, window, context))
                return use(EncoderWindow(display, window))
            } finally {
                EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
                EGL14.eglDestroySurface(display, window)
            }
        } finally {
            EGL14.eglDestroyContext(display, context)
        }
    } finally {
        EGL14.eglReleaseThread()
        EGL14.eglTerminate(display)
    }
}

internal class EncoderWindow(
    private val display: EGLDisplay,
    private val window: EGLSurface,
) {
    fun submit(timeNs: Long) {
        check(EGLExt.eglPresentationTimeANDROID(display, window, timeNs))
        check(EGL14.eglSwapBuffers(display, window))
    }
}
