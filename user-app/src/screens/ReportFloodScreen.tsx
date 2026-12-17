import { submissionErrorNotice, useNoticeModal } from '../components/useNoticeModal';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { AppText as Text, AppTextInput as TextInput } from '../components/Typography';
import { DashboardHeader } from '../components/DashboardHeader';
import { editorial } from '../components/EditorialTheme';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import { api } from '../services/api';
import { loadSession, SessionUser } from '../services/session';
import { useResponsiveLayout } from '../utils/responsive';
import { waitForSubmissionFeedbackPaint } from '../services/residentRescuePerformance';

function generateReportId() {
  const num = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  return `#${num.slice(-5)}`;
}

const WATER_LEVELS = ['Ankle', 'Knee', 'Waist', 'Chest', 'Roof'];
const FLOOD_TYPES = ['Flash Flood', 'River Overflow', 'Drainage Backflow', 'Storm Surge', 'Other'];

export default function ReportFloodScreen() {
  const { horizontalPadding } = useResponsiveLayout();
  const { showNotice, noticeModal } = useNoticeModal();
  const navigation = useNavigation();
  const [reportId] = useState(generateReportId);
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [location, setLocation] = useState('');
  const [deviceCoords, setDeviceCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [floodType, setFloodType] = useState('');
  const [waterLevel, setWaterLevel] = useState('');
  const [arePeopleTrapped, setArePeopleTrapped] = useState<'Yes' | 'No' | ''>('');
  const [estimatedPeople, setEstimatedPeople] = useState('');
  const [notes, setNotes] = useState('');
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    loadSession().then((session) => {
      setSessionUser(session?.user ?? null);
    });
  }, []);

  async function useDeviceLocation() {
    setLocating(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        showNotice('Location permission denied', 'Please allow location permission to use this feature.');
        return;
      }

      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const text = `Lat ${pos.coords.latitude.toFixed(6)}, Lng ${pos.coords.longitude.toFixed(6)}`;
      setLocation(text);
      setDeviceCoords({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
    } catch {
      showNotice('Location unavailable', 'Unable to get your device location right now.');
    } finally {
      setLocating(false);
    }
  }

  function applyProofImage(asset: ImagePicker.ImagePickerAsset) {
    if (!asset.base64) {
      showNotice('Image unavailable', 'Unable to read the selected image.');
      return;
    }

    const mimeType = asset.mimeType || 'image/jpeg';
    setImageBase64(`data:${mimeType};base64,${asset.base64}`);
    setImageUri(asset.uri || null);
  }

  async function takeProofImage() {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      showNotice('Camera needed', 'Please allow camera access to capture a photo of the current situation.');
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      quality: 0.6,
      base64: true,
    });

    if (!result.canceled && result.assets?.[0]) {
      applyProofImage(result.assets[0]);
    }
  }

  async function submitReport() {
    if (!location.trim() || !floodType || !waterLevel || !notes.trim() || !imageBase64) {
      showNotice('Incomplete report', 'Please provide location, flood type, water level, description, and uploaded proof image.');
      return;
    }

    setSubmitting(true);

    try {
      await waitForSubmissionFeedbackPaint();
      const parsed = String(location).match(/(-?\d+(?:\.\d+)?)\s*,?\s*(-?\d+(?:\.\d+)?)/);
      const fallbackLatitude = parsed ? Number(parsed[1]) : null;
      const fallbackLongitude = parsed ? Number(parsed[2]) : null;

      const response = await api.post('/reports', {
        reportType: 'flood',
        location,
        latitude: deviceCoords?.latitude ?? (Number.isFinite(fallbackLatitude) ? fallbackLatitude : null),
        longitude: deviceCoords?.longitude ?? (Number.isFinite(fallbackLongitude) ? fallbackLongitude : null),
        incidentType: floodType,
        waterLevel,
        arePeopleTrapped,
        estimatedPeople,
        notes,
        imageBase64,
        fullName: `${sessionUser?.firstName || ''} ${sessionUser?.lastName || ''}`.trim() || sessionUser?.username || '',
        contactNumber: sessionUser?.contactNumber || '',
      });

      const createdCode = response.data?.report_code || reportId;
      showNotice(
        Platform.OS === 'web' ? 'Flood report sent' : 'Flood report submitted',
        Platform.OS === 'web' ? `Your report number is ${createdCode}.` : `Report ID ${createdCode}`,
      );
      setFloodType('');
      setWaterLevel('');
      setArePeopleTrapped('');
      setEstimatedPeople('');
      setLocation('');
      setNotes('');
      setImageBase64(null);
      setImageUri(null);
      setDeviceCoords(null);
    } catch (err: any) {
      const message = err?.response?.data?.message || 'Unable to submit report right now.';
      const notice = submissionErrorNotice(err, message);
      showNotice(notice.title, notice.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <View style={st.root}>
      {noticeModal}
      <DashboardHeader backAction={
        <TouchableOpacity style={st.backBtn} onPress={() => navigation.goBack()} accessibilityLabel="Go back">
          <MaterialCommunityIcons name="arrow-left" size={20} color="#111111" />
        </TouchableOpacity>
      } />

      <ScrollView contentContainerStyle={[st.content, { paddingHorizontal: horizontalPadding }]}>
        <Text style={st.pageTitle}>Flood Report</Text>
        <Text style={st.reportId}>{Platform.OS === 'web' ? 'Report number' : 'Report ID'}: {reportId}</Text>

        <View style={st.card}>
          <Text style={st.sectionTitle}>{Platform.OS === 'web' ? 'Your Information' : 'Reporter Information'}</Text>
          <View style={st.infoRow}>
            <MaterialCommunityIcons name="account-outline" size={18} color="#64748b" />
            <Text style={st.infoText}>
              {`${sessionUser?.firstName || ''} ${sessionUser?.lastName || ''}`.trim() || sessionUser?.username || 'N/A'}
            </Text>
          </View>
          <View style={st.infoRow}>
            <MaterialCommunityIcons name="phone-outline" size={18} color="#64748b" />
            <Text style={st.infoText}>{sessionUser?.contactNumber || 'N/A'}</Text>
          </View>
          <View style={st.inputRow}>
            <MaterialCommunityIcons name="map-marker-outline" size={18} color="#64748b" />
            <TextInput
              style={st.input}
              value={location}
              onChangeText={setLocation}
              placeholder="Address / Location"
              placeholderTextColor="#94a3b8"
            />
          </View>
          <TouchableOpacity style={st.secondaryBtn} onPress={useDeviceLocation} disabled={locating}>
            {locating ? <ActivityIndicator color={editorial.accent} /> : <Text style={st.secondaryBtnText}>{Platform.OS === 'web' ? 'Use My Location' : 'Use Device Location'}</Text>}
          </TouchableOpacity>

          <TouchableOpacity style={[st.secondaryBtn, { marginTop: 8 }]} onPress={takeProofImage}>
            <MaterialCommunityIcons name="camera" size={16} color={editorial.accent} />
            <Text style={st.secondaryBtnText}>{Platform.OS === 'web' ? 'Add Photo' : 'Send Proof'}</Text>
          </TouchableOpacity>
          {imageUri ? <Image source={{ uri: imageUri }} style={st.previewImage} /> : null}
        </View>

        <View style={st.card}>
          <Text style={st.sectionTitle}>{Platform.OS === 'web' ? 'Flood Details' : 'Incident Details'}</Text>

          <Text style={st.fieldLabel}>Flood Type</Text>
          <View style={st.chipWrap}>
            {FLOOD_TYPES.map((item) => {
              const active = floodType === item;
              return (
                <TouchableOpacity
                  key={item}
                  style={[st.chip, active && st.chipActive]}
                  onPress={() => setFloodType(item)}
                >
                  <Text style={[st.chipText, active && st.chipTextActive]}>{item}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={[st.fieldLabel, { marginTop: 10 }]}>Water Level</Text>
          <View style={st.chipWrap}>
            {WATER_LEVELS.map((item) => {
              const active = waterLevel === item;
              return (
                <TouchableOpacity
                  key={item}
                  style={[st.chip, active && st.chipActive]}
                  onPress={() => setWaterLevel(item)}
                >
                  <Text style={[st.chipText, active && st.chipTextActive]}>{item}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={[st.fieldLabel, { marginTop: 10 }]}>Are people trapped?</Text>
          <View style={st.inlineRow}>
            {(['Yes', 'No'] as const).map((item) => {
              const active = arePeopleTrapped === item;
              return (
                <TouchableOpacity
                  key={item}
                  style={[st.smallChip, active && st.chipActive]}
                  onPress={() => setArePeopleTrapped(item)}
                >
                  <Text style={[st.chipText, active && st.chipTextActive]}>{item}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={[st.fieldLabel, { marginTop: 10 }]}>Estimated number of people</Text>
          <View style={st.inputRow}>
            <MaterialCommunityIcons name="account-group-outline" size={18} color="#64748b" />
            <TextInput
              style={st.input}
              value={estimatedPeople}
              onChangeText={setEstimatedPeople}
              placeholder="e.g. 5"
              keyboardType="number-pad"
              placeholderTextColor="#94a3b8"
            />
          </View>

          <Text style={[st.sectionTitle, { marginTop: 8 }]}>{Platform.OS === 'web' ? 'More Details' : 'Additional Notes'}</Text>
          <TextInput
            style={st.notesInput}
            value={notes}
            onChangeText={setNotes}
            placeholder="Enter additional details"
            placeholderTextColor="#94a3b8"
            multiline
            textAlignVertical="top"
          />
        </View>

        <TouchableOpacity style={st.submitBtn} onPress={submitReport} disabled={submitting}>
          {submitting ? <ActivityIndicator color="#fff" /> : <Text style={st.submitBtnText}>{Platform.OS === 'web' ? 'Send Flood Report' : 'Submit Report'}</Text>}
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#ffffff' },
  backBtn: {
    width: 30,
    height: 30,
    marginRight: 4,
    borderRadius: 15,
    backgroundColor: '#f1f3f4',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { flexGrow: 1, width: '100%', maxWidth: 760, alignSelf: 'center', paddingTop: 14, paddingBottom: 30, backgroundColor: editorial.background },
  pageTitle: { color: editorial.ink, fontSize: 24, lineHeight: 28, marginBottom: 8 },
  reportId: { color: '#555555', fontSize: 12, fontWeight: '700', marginBottom: 10 },
  card: { backgroundColor: editorial.surface, borderRadius: 12, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: editorial.border },
  sectionTitle: { color: editorial.ink, fontSize: 18, fontWeight: '400', marginBottom: 10 },
  fieldLabel: { color: '#333333', fontSize: 12, fontWeight: '700', marginBottom: 6 },
  inputRow: {
    borderWidth: 1,
    borderColor: editorial.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
  },
  input: { flex: 1, marginLeft: 8, color: '#111111', fontSize: 14 },
  infoRow: {
    borderWidth: 1,
    borderColor: editorial.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fafafa',
  },
  infoText: { marginLeft: 8, color: '#333333', fontSize: 13, fontWeight: '700' },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: editorial.accent,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    backgroundColor: editorial.accentSoft,
  },
  secondaryBtnText: { color: editorial.accent, fontSize: 12, fontWeight: '700' },
  previewImage: {
    width: '100%',
    height: 140,
    borderRadius: 10,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#d8dee3',
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chip: {
    borderWidth: 1,
    borderColor: '#d8dee3',
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: '#fff',
  },
  smallChip: {
    borderWidth: 1,
    borderColor: '#d8dee3',
    borderRadius: 7,
    paddingHorizontal: 16,
    paddingVertical: 7,
    backgroundColor: '#fff',
  },
  chipActive: { backgroundColor: editorial.accentSoft, borderColor: editorial.accent },
  chipText: { color: '#333333', fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: editorial.accent },
  notesInput: {
    borderWidth: 1,
    borderColor: '#d8dee3',
    borderRadius: 8,
    minHeight: 90,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: '#111111',
    fontSize: 14,
    backgroundColor: '#fff',
  },
  submitBtn: {
    backgroundColor: editorial.accent,
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  submitBtnText: { color: '#fff', fontSize: 14, fontWeight: '900' },
});
