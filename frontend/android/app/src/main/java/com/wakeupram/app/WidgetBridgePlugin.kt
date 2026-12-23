package com.wakeupram.app

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.os.Build
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.wakeupram.app.widget.CountdownWidgetPrefs
import com.wakeupram.app.widget.WidgetCache
import com.wakeupram.app.widget.WidgetKind
import com.wakeupram.app.widget.WidgetRenderer
import com.wakeupram.app.widget.WidgetScheduler

/** The app's side of the home-screen widgets. Used by src/services/widgetSession.ts. */
@CapacitorPlugin(name = "WidgetBridge")
class WidgetBridgePlugin : Plugin() {
    /** Call after the stored widget session was written or removed. Old data
     * leaves every widget before this resolves. */
    @PluginMethod
    fun sessionChanged(call: PluginCall) {
        val signedOut = call.getBoolean("signedOut", false) ?: false
        WidgetScheduler.cancelPendingActions(context)
        WidgetCache.clear(context)
        if (signedOut) CountdownWidgetPrefs.clearAll(context)
        WidgetRenderer.renderAll(context)
        if (!signedOut) WidgetScheduler.refreshNow(context)
        call.resolve()
    }

    /** Something a widget shows has changed. Bursts collapse into one request. */
    @PluginMethod
    fun refresh(call: PluginCall) {
        WidgetScheduler.refreshNow(context, delaySeconds = 2)
        call.resolve()
    }

    @PluginMethod
    fun status(call: PluginCall) {
        val placed = JSObject()
        WidgetKind.values().forEach { placed.put(it.id, it.placedIds(context).size) }
        call.resolve(JSObject().put("placed", placed).put("canPin", canPin()))
    }

    /** Asks the launcher to show its "add widget" dialog. */
    @PluginMethod
    fun pin(call: PluginCall) {
        val kind = WidgetKind.values().firstOrNull { it.id == call.getString("kind") }
        if (kind == null) {
            call.reject("Unknown widget")
            return
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !canPin()) {
            call.reject("This launcher can't add widgets from inside an app", "UNSUPPORTED")
            return
        }
        AppWidgetManager.getInstance(context).requestPinAppWidget(ComponentName(context, kind.provider), null, null)
        call.resolve()
    }

    private fun canPin(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        AppWidgetManager.getInstance(context).isRequestPinAppWidgetSupported
}
