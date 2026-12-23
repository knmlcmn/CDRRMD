import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { AppText as Text, AppTextInput as TextInput } from '../components/Typography';
import { AuthShell, authColors } from '../components/AuthShell';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { postAuth } from '../services/api';
import { SessionData } from '../services/session';

type Props = {
  onLoginSuccess: (session: SessionData) => Promise<void>;
  onShowRegister: () => void;
  onForgotPassword: () => void;
};

export default function LoginScreen({ onLoginSuccess, onShowRegister, onForgotPassword }: Props) {
  const { width, height } = useWindowDimensions();
  const wide = width >= 900 && width / Math.max(height, 1) >= 1.25;
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [focusedField, setFocusedField] = useState<'identifier' | 'password' | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onLogin() {
    if (!identifier.trim() || !password) {
      setError('Please enter your email or responder Account ID and password.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const normalizedIdentifier = identifier.trim();
      const isEmail = normalizedIdentifier.includes('@');
      const loginIdentifier = isEmail ? normalizedIdentifier.toLowerCase() : normalizedIdentifier.toUpperCase();
      const res = await postAuth('/auth/login', {
        identifier: loginIdentifier,
        ...(isEmail ? { email: loginIdentifier } : { accountId: loginIdentifier }),
        password,
      });
      const nextSession = res.data as SessionData;
      const allowedRole = ['user', 'rescuer', 'barangay_rescuer'].includes(nextSession?.user?.role || '');
      if (!nextSession?.user || !allowedRole) {
        setError('This account cannot use the CDRRMD app.');
        return;
      }
      await onLoginSuccess(nextSession);
    } catch (err: any) {
      if (err?.code === 'ECONNABORTED' || err?.message?.toLowerCase?.().includes('network')) {
        setError('Cannot reach the server. Check your connection and try again.');
      } else {
        setError(err?.response?.data?.message || err?.message || 'Invalid email, Account ID, or password.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell centerContent title="Welcome back" subtitle="Sign in as a resident or authorized emergency responder.">
      <KeyboardAvoidingView style={styles.keyboard} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={styles.scrollView} contentContainerStyle={styles.scroll} contentInsetAdjustmentBehavior="automatic" keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" bounces={false} showsVerticalScrollIndicator={false}>
          <View style={styles.form}>
            <Text style={[styles.sectionLabel, wide && styles.sectionLabelWide]}>Account credentials</Text>

            <View style={[styles.inputWrap, wide && styles.inputWrapWide, focusedField === 'identifier' && styles.inputWrapFocused]}>
              <MaterialCommunityIcons name="account-outline" size={wide ? 25 : 19} color={authColors.blue} />
              <TextInput
                value={identifier}
                onChangeText={setIdentifier}
                placeholder="Resident email or responder Account ID"
                placeholderTextColor="#526170"
                style={[styles.input, wide && styles.inputWide]}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                returnKeyType="next"
                accessibilityLabel="Resident email or responder Account ID"
                onFocus={() => setFocusedField('identifier')}
                onBlur={() => setFocusedField(null)}
              />
            </View>

            <View style={[styles.inputWrap, wide && styles.inputWrapWide, focusedField === 'password' && styles.inputWrapFocused]}>
              <MaterialCommunityIcons name="lock-outline" size={wide ? 25 : 19} color={authColors.blue} />
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="Password"
                placeholderTextColor="#526170"
                style={[styles.input, wide && styles.inputWide]}
                secureTextEntry={!showPassword}
                onSubmitEditing={onLogin}
                accessibilityLabel="Password"
                onFocus={() => setFocusedField('password')}
                onBlur={() => setFocusedField(null)}
              />
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={showPassword ? 'Hide password' : 'Show password'} hitSlop={10} onPress={() => setShowPassword((value) => !value)}>
                <MaterialCommunityIcons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={wide ? 23 : 17} color="#526170" />
              </TouchableOpacity>
            </View>

            <TouchableOpacity style={[styles.forgotButton, wide && styles.forgotButtonWide]} onPress={onForgotPassword}>
              <Text style={[styles.forgotText, wide && styles.forgotTextWide]}>Forgot password?</Text>
            </TouchableOpacity>

            {error ? <View accessibilityRole="alert" style={styles.errorBox}><MaterialCommunityIcons name="alert-circle-outline" size={17} color={authColors.danger} /><Text style={styles.errorText}>{error}</Text></View> : null}

            <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: loading, busy: loading }} style={[styles.primaryButton, wide && styles.primaryButtonWide, loading && styles.buttonDisabled]} onPress={onLogin} disabled={loading} activeOpacity={0.85}>
              {loading ? <ActivityIndicator color="#fff" /> : <><Text style={[styles.primaryButtonText, wide && styles.primaryButtonTextWide]}>Sign in securely</Text><MaterialCommunityIcons name="arrow-right" size={wide ? 24 : 18} color="#fff" /></>}
            </TouchableOpacity>

            <View style={[styles.footerRow, wide && styles.footerRowWide]}>
              <Text style={[styles.footerText, wide && styles.footerTextWide]}>No account yet? </Text>
              <TouchableOpacity onPress={onShowRegister}>
                <Text style={[styles.footerLink, wide && styles.footerLinkWide]}>Create Account</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  keyboard: { flex: 1, minWidth: 0, alignSelf: 'stretch' },
  scrollView: { flex: 1, minWidth: 0, alignSelf: 'stretch' },
  scroll: { flexGrow: 1, minWidth: 0, alignSelf: 'stretch', paddingBottom: 2 },
  form: { flex: 1, minWidth: 0, alignSelf: 'stretch' },
  sectionLabel: { color: authColors.ink, fontSize: 12, lineHeight: 16, fontWeight: '900', marginBottom: 10, letterSpacing: 0.25 },
  sectionLabelWide: { fontSize: 17, lineHeight: 22, marginBottom: 23, letterSpacing: -0.1 },
  inputWrap: {
    minHeight: 50, borderWidth: 1, borderColor: authColors.border, borderRadius: 12, paddingHorizontal: 14,
    alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', marginBottom: 11, backgroundColor: '#fafdff',
  },
  inputWrapWide: { minHeight: 62, borderRadius: 18, paddingHorizontal: 20, marginBottom: 20, backgroundColor: '#ffffff' },
  inputWrapFocused: { borderColor: authColors.blue, borderWidth: 2, backgroundColor: '#ffffff' },
  input: { flex: 1, minWidth: 0, color: authColors.ink, fontSize: 13, marginLeft: 9, paddingVertical: 0 },
  inputWide: { fontSize: 16, marginLeft: 14 },
  forgotButton: { alignSelf: 'flex-end', marginRight: 8, marginBottom: 18 },
  forgotButtonWide: { marginLeft: 'auto', marginRight: 2, marginTop: -4, marginBottom: 31 },
  forgotText: { color: authColors.blue, fontSize: 11, fontWeight: '900' },
  forgotTextWide: { fontSize: 14 },
  errorBox: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, marginBottom: 11, borderRadius: 10, borderWidth: 1, borderColor: '#fac5c8', backgroundColor: '#fff3f3' },
  errorText: { flex: 1, color: authColors.danger, fontSize: 11, lineHeight: 16 },
  primaryButton: { alignSelf: 'stretch', height: 50, flexDirection: 'row', gap: 8, borderRadius: 12, backgroundColor: authColors.blue, alignItems: 'center', justifyContent: 'center', marginBottom: 14, shadowColor: authColors.navy, shadowOpacity: 0.18, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  primaryButtonWide: { height: 66, borderRadius: 18, gap: 18, marginBottom: 0 },
  buttonDisabled: { opacity: 0.62 },
  primaryButtonText: { color: '#fff', fontSize: 15, fontWeight: '900' },
  primaryButtonTextWide: { fontSize: 19 },
  footerRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  footerRowWide: { marginTop: 36 },
  footerText: { color: '#555555', fontSize: 11 },
  footerTextWide: { fontSize: 14 },
  footerLink: { color: authColors.blue, fontSize: 11, fontWeight: '900' },
  footerLinkWide: { fontSize: 14 },
});
