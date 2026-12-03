package com.tls.rider;

import android.content.Context;
import android.content.Intent;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "RiderAlertService")
public class RiderAlertPlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        String baseUrl = call.getString("baseUrl", "");
        String riderId = call.getString("riderId", "");
        String token = call.getString("token", "");
        if (baseUrl == null || baseUrl.isEmpty() || riderId == null || riderId.isEmpty()) {
            call.reject("Missing baseUrl or riderId");
            return;
        }

        Context ctx = getContext();
        Intent intent = new Intent(ctx, RiderAlertService.class);
        intent.setAction(RiderAlertService.ACTION_START);
        intent.putExtra(RiderAlertService.EXTRA_BASE_URL, baseUrl);
        intent.putExtra(RiderAlertService.EXTRA_RIDER_ID, riderId);
        intent.putExtra(RiderAlertService.EXTRA_TOKEN, token != null ? token : "");
        ContextCompat.startForegroundService(ctx, intent);

        JSObject ret = new JSObject();
        ret.put("started", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, RiderAlertService.class);
        intent.setAction(RiderAlertService.ACTION_STOP);
        ctx.startService(intent);

        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void markSelfAction(PluginCall call) {
        String taskId = call.getString("taskId", "");
        RiderAlertService.markSelfAction(taskId);
        call.resolve();
    }

    @PluginMethod
    public void isRunning(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("running", RiderAlertService.isServiceRunning);
        call.resolve(ret);
    }
}
