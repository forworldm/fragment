package com.example.codepop.ui.qr;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.LifecycleOwner;

import com.google.common.util.concurrent.ListenableFuture;
import com.google.zxing.PlanarYUVLuminanceSource;

import java.nio.ByteBuffer;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.BooleanSupplier;

/** Owns camera binding, luminance extraction and frame analysis. */
final class QrCameraController implements AutoCloseable {
    interface Listener {
        void onReady(boolean flashAvailable);

        void onUnavailable();

        void onDecoded(String text);
    }

    private final Context context;
    private final LifecycleOwner owner;
    private final PreviewView previewView;
    private final BooleanSupplier canAnalyze;
    private final Listener listener;
    private final ExecutorService analysisExecutor = Executors.newSingleThreadExecutor();
    private volatile boolean closed;
    private ProcessCameraProvider cameraProvider;
    private Camera camera;
    private boolean torchOn;

    QrCameraController(Context context, LifecycleOwner owner, PreviewView previewView,
            BooleanSupplier canAnalyze, Listener listener) {
        this.context = context;
        this.owner = owner;
        this.previewView = previewView;
        this.canAnalyze = canAnalyze;
        this.listener = listener;
    }

    void start() {
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(context);
        future.addListener(() -> {
            if (closed) {
                return;
            }
            try {
                cameraProvider = future.get();
                Preview preview = new Preview.Builder().build();
                preview.setSurfaceProvider(previewView.getSurfaceProvider());

                ImageAnalysis analysis = new ImageAnalysis.Builder()
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .build();
                analysis.setAnalyzer(analysisExecutor, this::analyzeFrame);

                cameraProvider.unbindAll();
                camera = cameraProvider.bindToLifecycle(
                        owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis);
                listener.onReady(camera.getCameraInfo().hasFlashUnit());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                listener.onUnavailable();
            } catch (ExecutionException | RuntimeException e) {
                listener.onUnavailable();
            }
        }, ContextCompat.getMainExecutor(context));
    }

    private void analyzeFrame(@NonNull ImageProxy image) {
        try {
            if (closed || !canAnalyze.getAsBoolean()) {
                return;
            }
            ImageProxy.PlaneProxy yPlane = image.getPlanes()[0];
            ByteBuffer buffer = yPlane.getBuffer();
            int width = image.getWidth();
            int height = image.getHeight();
            int rowStride = yPlane.getRowStride();
            int pixelStride = yPlane.getPixelStride();
            byte[] yData = extractYPlane(buffer, width, height, rowStride, pixelStride);
            PlanarYUVLuminanceSource source = new PlanarYUVLuminanceSource(
                    yData, width, height, 0, 0, width, height, false);
            String text = QrImageDecoder.decodeLuminance(source);
            if (text != null && !text.isEmpty()) {
                ContextCompat.getMainExecutor(context).execute(() -> {
                    if (!closed && canAnalyze.getAsBoolean()) {
                        listener.onDecoded(text);
                    }
                });
            }
        } catch (RuntimeException ignored) {
            // A malformed device frame must not terminate camera analysis.
        } finally {
            image.close();
        }
    }

    private static byte[] extractYPlane(ByteBuffer buffer, int width, int height,
            int rowStride, int pixelStride) {
        buffer.rewind();
        byte[] out = new byte[width * height];
        if (pixelStride == 1 && rowStride == width) {
            buffer.get(out, 0, Math.min(out.length, buffer.remaining()));
            return out;
        }
        int limit = buffer.limit();
        for (int row = 0; row < height; row++) {
            int rowStart = row * rowStride;
            int dstOffset = row * width;
            for (int col = 0; col < width; col++) {
                int index = rowStart + col * pixelStride;
                if (index < limit) {
                    out[dstOffset + col] = buffer.get(index);
                }
            }
        }
        return out;
    }

    boolean toggleTorch() {
        if (camera != null && camera.getCameraInfo().hasFlashUnit()) {
            torchOn = !torchOn;
            camera.getCameraControl().enableTorch(torchOn);
        }
        return torchOn;
    }

    @Override
    public void close() {
        closed = true;
        if (cameraProvider != null) {
            cameraProvider.unbindAll();
        }
        analysisExecutor.shutdownNow();
    }
}
