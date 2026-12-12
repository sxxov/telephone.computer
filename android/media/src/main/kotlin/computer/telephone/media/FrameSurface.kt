package computer.telephone.media

import android.graphics.SurfaceTexture
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.opengl.Matrix
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

private const val MATRIX_ELEMENTS = 16
private const val QUAD_VERTICES = 4
private const val CORNER_COMPONENTS = 2

internal fun <T> useFrameSurface(
    output: Surface,
    target: VideoEncoder,
    block: (FrameSurface) -> T,
): T =
    useEncoderWindow(output) { window ->
        val listener = HandlerThread("Media frames").apply { start() }
        try {
            val texture = makeTexture()
            val image = SurfaceTexture(texture)
            val surface = Surface(image)
            try {
                val ready = Semaphore(0)
                image.setOnFrameAvailableListener({ ready.release() }, Handler(listener.looper))
                block(FrameSurface(surface, target, window, image, texture, ready))
            } finally {
                surface.release()
                image.release()
            }
        } finally {
            listener.quitSafely()
        }
    }

/** Draws each decoded frame into the encoder's window. The texture transform accounts for the decoder's crop. */
internal class FrameSurface(
    val surface: Surface,
    target: VideoEncoder,
    private val window: EncoderWindow,
    private val image: SurfaceTexture,
    texture: Int,
    private val ready: Semaphore,
) {
    private val program = makeProgram()
    private val sourceTransform = FloatArray(MATRIX_ELEMENTS)
    private val source = GLES20.glGetUniformLocation(program, "sourceTransform")
    private val corners = makeCorners()

    init {
        GLES20.glUseProgram(program)
        GLES20.glViewport(0, 0, target.frame.width, target.frame.height)
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, texture)
        val turn =
            FloatArray(
                MATRIX_ELEMENTS,
            ).apply { Matrix.setRotateM(this, 0, -target.rotation.toFloat(), 0f, 0f, 1f) }
        GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(program, "rotation"), 1, false, turn, 0)
        val coordinates = GLES20.glGetAttribLocation(program, "corner")
        GLES20.glEnableVertexAttribArray(coordinates)
        GLES20.glVertexAttribPointer(coordinates, CORNER_COMPONENTS, GLES20.GL_FLOAT, false, 0, corners)
    }

    fun draw(
        timeUs: Long,
        active: () -> Unit,
    ) {
        while (!ready.tryAcquire(CODEC_POLL_US, TimeUnit.MICROSECONDS)) active()
        image.updateTexImage()
        image.getTransformMatrix(sourceTransform)
        GLES20.glUniformMatrix4fv(source, 1, false, sourceTransform, 0)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, QUAD_VERTICES)
        check(GLES20.glGetError() == GLES20.GL_NO_ERROR)
        window.submit(timeUs * MICROS_PER_MILLI)
    }
}

private fun makeCorners() =
    ByteBuffer
        .allocateDirect(QUAD_VERTICES * CORNER_COMPONENTS * Float.SIZE_BYTES)
        .order(ByteOrder.nativeOrder())
        .asFloatBuffer()
        .apply {
            put(floatArrayOf(0f, 0f, 1f, 0f, 0f, 1f, 1f, 1f))
            position(0)
        }

private fun makeTexture(): Int {
    val names = IntArray(1)
    GLES20.glGenTextures(1, names, 0)
    val target = GLES11Ext.GL_TEXTURE_EXTERNAL_OES
    GLES20.glBindTexture(target, names[0])
    GLES20.glTexParameteri(target, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(target, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(target, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
    GLES20.glTexParameteri(target, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
    return names[0]
}

private fun makeProgram(): Int {
    val program = GLES20.glCreateProgram()
    GLES20.glAttachShader(program, buildShader(GLES20.GL_VERTEX_SHADER, VERTEX_SHADER))
    GLES20.glAttachShader(program, buildShader(GLES20.GL_FRAGMENT_SHADER, FRAGMENT_SHADER))
    GLES20.glLinkProgram(program)
    val status = IntArray(1)
    GLES20.glGetProgramiv(program, GLES20.GL_LINK_STATUS, status, 0)
    check(status[0] == GLES20.GL_TRUE)
    return program
}

private fun buildShader(
    type: Int,
    source: String,
): Int {
    val shader = GLES20.glCreateShader(type)
    GLES20.glShaderSource(shader, source)
    GLES20.glCompileShader(shader)
    val status = IntArray(1)
    GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, status, 0)
    check(status[0] == GLES20.GL_TRUE)
    return shader
}

private const val VERTEX_SHADER = """
attribute vec2 corner;
uniform mat4 sourceTransform;
uniform mat4 rotation;
varying vec2 location;
void main() {
    gl_Position = rotation * vec4(corner * 2.0 - 1.0, 0.0, 1.0);
    location = (sourceTransform * vec4(corner, 0.0, 1.0)).xy;
}
"""

private const val FRAGMENT_SHADER = """
#extension GL_OES_EGL_image_external : require
precision mediump float;
uniform samplerExternalOES frame;
varying vec2 location;
void main() {
    gl_FragColor = texture2D(frame, location);
}
"""
