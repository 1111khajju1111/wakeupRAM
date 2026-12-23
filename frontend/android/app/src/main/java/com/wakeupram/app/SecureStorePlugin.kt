package com.wakeupram.app

import android.content.Context
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/** Small secrets, encrypted on disk: the sign-in tokens. Used by
 * src/services/tokenStorage.ts. */
@CapacitorPlugin(name = "SecureStore")
class SecureStorePlugin : Plugin() {
    private val vault = Vault("wakeupram.session")
    private val prefs by lazy { context.getSharedPreferences("secure_store", Context.MODE_PRIVATE) }

    @PluginMethod
    fun get(call: PluginCall) {
        val key = call.getString("key") ?: return call.reject("A key is needed")
        val value = prefs.getString(key, null)?.let { vault.open(Base64.decode(it, Base64.NO_WRAP)) }
        call.resolve(JSObject().put("value", value?.let { String(it) }))
    }

    @PluginMethod
    fun set(call: PluginCall) {
        val key = call.getString("key") ?: return call.reject("A key is needed")
        val value = call.getString("value") ?: return call.reject("A value is needed")
        try {
            val sealed = Base64.encodeToString(vault.seal(value.toByteArray()), Base64.NO_WRAP)
            // commit, not apply: a token must be on disk before the old one is forgotten.
            if (prefs.edit().putString(key, sealed).commit()) call.resolve() else call.reject("Couldn't save")
        } catch (e: java.security.GeneralSecurityException) {
            call.reject("The phone's keystore isn't available", e)
        }
    }

    @PluginMethod
    fun remove(call: PluginCall) {
        val key = call.getString("key") ?: return call.reject("A key is needed")
        prefs.edit().remove(key).commit()
        call.resolve()
    }
}
