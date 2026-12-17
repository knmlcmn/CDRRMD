import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Platform,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { markInitializationEnd, markInitializationStart } from '../utils/performanceDiagnostics';

type PlatformMapProps = {
  html: string;
  baseUrl?: string;
  style?: StyleProp<ViewStyle>;
  onMessage?: (data: string) => void;
  preserveState?: boolean;
  updateMessage?: object | null;
  onGestureActiveChange?: (active: boolean) => void;
};

export default function PlatformMap({
  html,
  baseUrl,
  style,
  onMessage,
  preserveState = false,
  updateMessage = null,
  onGestureActiveChange,
}: PlatformMapProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const webViewRef = useRef<WebView>(null);
  const lastPostedMessageRef = useRef('');
  const initialHtmlRef = useRef(html);
  const initializationMarkerRef = useRef(markInitializationStart('PlatformMap/WebView'));
  const renderedHtml = preserveState ? initialHtmlRef.current : html;
  const nativeSource = useMemo(
    () => (baseUrl ? { html: renderedHtml, baseUrl } : { html: renderedHtml }),
    [baseUrl, renderedHtml],
  );

  const postUpdate = useCallback((force = false) => {
    if (!updateMessage) return;
    const message = JSON.stringify(updateMessage);
    if (!force && message === lastPostedMessageRef.current) return;
    lastPostedMessageRef.current = message;
    if (Platform.OS === 'web') {
      iframeRef.current?.contentWindow?.postMessage(updateMessage, '*');
    } else {
      webViewRef.current?.postMessage(message);
    }
  }, [updateMessage]);

  useEffect(() => {
    if (preserveState) postUpdate();
  }, [postUpdate, preserveState]);

  useEffect(() => {
    if (Platform.OS !== 'web') {
      return;
    }

    const handleMessage = (event: MessageEvent) => {
      if (
        iframeRef.current &&
        event.source !== iframeRef.current.contentWindow
      ) {
        return;
      }

      if (typeof event.data === 'string') {
        onMessage?.(event.data);
      }
    };

    window.addEventListener('message', handleMessage);

    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [onMessage]);

  const handleNativeMessage = (event: WebViewMessageEvent) => {
    onMessage?.(event.nativeEvent.data);
  };

  const handleLoaded = () => {
    markInitializationEnd(initializationMarkerRef.current);
    initializationMarkerRef.current = null;
    postUpdate(true);
  };

  if (Platform.OS === 'web') {
    return (
      <View style={[styles.container, style]}>
        <iframe
          ref={iframeRef}
          title="Rescue Map"
          srcDoc={renderedHtml}
          allow="geolocation"
          onLoad={handleLoaded}
          onPointerDown={() => onGestureActiveChange?.(true)}
          onPointerUp={() => onGestureActiveChange?.(false)}
          onPointerCancel={() => onGestureActiveChange?.(false)}
          onPointerLeave={() => onGestureActiveChange?.(false)}
          style={{
            width: '100%',
            height: '100%',
            border: 'none',
            display: 'block',
            touchAction: 'none',
            overscrollBehavior: 'contain',
          }}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, style]}>
      <WebView
        ref={webViewRef}
        originWhitelist={['*']}
        source={nativeSource}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        nestedScrollEnabled
        overScrollMode="never"
        setBuiltInZoomControls={false}
        mixedContentMode="always"
        onMessage={handleNativeMessage}
        onLoadEnd={handleLoaded}
        onTouchStart={() => onGestureActiveChange?.(true)}
        onTouchEnd={() => onGestureActiveChange?.(false)}
        onTouchCancel={() => onGestureActiveChange?.(false)}
        style={styles.webView}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    height: '100%',
    overflow: 'hidden',
  },

  webView: {
    flex: 1,
  },
});
