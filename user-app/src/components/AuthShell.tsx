import type { ReactNode } from 'react';
import { Image, ImageBackground, StyleSheet, useWindowDimensions, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Svg, { ClipPath, Defs, Image as SvgImage, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { AppText as Text } from './Typography';

const AUTH_PHOTO_PATH = 'M0 0H590C500 150 470 730 350 1000H0Z';
const AUTH_EDGE_PATH = 'M590 0C500 150 470 730 350 1000';

export const authColors = {
  navy: '#082b49',
  navySoft: '#123f63',
  blue: '#1f6699',
  ice: '#eef6fb',
  ink: '#102f49',
  muted: '#60758a',
  border: '#cbdce8',
  gold: '#d8aa2b',
  white: '#ffffff',
  danger: '#b4232d',
};

export function AuthShell({
  children,
  title,
  subtitle,
  centerContent = false,
  desktopContentMaxWidth = 620,
  loginDesign = false,
  approvedDesign = false,
}: {
  children: ReactNode;
  title: string;
  subtitle: string;
  centerContent?: boolean;
  desktopContentMaxWidth?: number;
  loginDesign?: boolean;
  approvedDesign?: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const wide = width >= 1024;
  const splitLogin = width >= 960;
  const stackedTabletLogin = !splitLogin && width >= 600;
  const compactLogin = width < 480 || height < 700;
  const shortLogin = !splitLogin && height < 560;

  if (loginDesign || approvedDesign) {
    return (
      <View style={styles.loginRoot}>
        {splitLogin ? (
          <Svg pointerEvents="none" width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
            <Defs>
              <ClipPath id="approved-auth-photo-clip"><Path d={AUTH_PHOTO_PATH} /></ClipPath>
              <LinearGradient id="approved-auth-navy-fade" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#032f5d" stopOpacity="0.98" />
                <Stop offset="0.7" stopColor="#064276" stopOpacity="0.42" />
                <Stop offset="1" stopColor="#064276" stopOpacity="0" />
              </LinearGradient>
            </Defs>
            <SvgImage href={require('../../assets/calamba-city-hall-login.webp')} x="0" y="0" width="1000" height="1000" preserveAspectRatio="xMidYMid slice" clipPath="url(#approved-auth-photo-clip)" />
            <Rect x="0" y="0" width="1000" height="250" fill="url(#approved-auth-navy-fade)" clipPath="url(#approved-auth-photo-clip)" />
            <Path d="M0 0H590C552 47 528 104 512 170H0Z" fill="#032f5d" opacity="0.5" />
            <Path d={AUTH_EDGE_PATH} fill="none" stroke="#063765" strokeWidth="34" />
            <Path d={AUTH_EDGE_PATH} fill="none" stroke="#f1c53d" strokeWidth="18" />
            <Path d="M330 0C365 68 410 99 470 105C531 112 559 73 570 0" fill="none" stroke="#76a9ce" strokeOpacity="0.42" strokeWidth="1.4" />
            <Path d="M353 0C383 52 421 77 469 80C515 83 538 55 547 0" fill="none" stroke="#76a9ce" strokeOpacity="0.34" strokeWidth="1.4" />
            <Path d="M690 1000C724 916 772 884 839 887C905 891 942 857 973 795" fill="none" stroke="#2e91c8" strokeOpacity="0.38" strokeWidth="1.4" />
            <Path d="M727 1000C752 941 788 917 839 920C891 924 921 899 946 850" fill="none" stroke="#2e91c8" strokeOpacity="0.3" strokeWidth="1.4" />
            <Path d="M768 0C779 64 811 92 865 87C920 82 952 104 1000 160" fill="none" stroke="#2e91c8" strokeOpacity="0.38" strokeWidth="1.4" />
            <Path d="M803 0C812 41 833 59 868 56C912 52 945 74 1000 127" fill="none" stroke="#2e91c8" strokeOpacity="0.3" strokeWidth="1.4" />
          </Svg>
        ) : (
          <View pointerEvents="none" style={[styles.loginHeroStacked, { height: shortLogin ? 104 : Math.max(164, Math.min(238, height * 0.29)) }]}>
            <Image source={require('../../assets/calamba-city-hall-login.webp')} resizeMode="cover" style={styles.loginHeroImage} />
            <View style={styles.loginHeroShade} />
          </View>
        )}

        <View style={[styles.loginBrandRow, !splitLogin && styles.loginBrandRowMobile, compactLogin && styles.loginBrandRowCompact, shortLogin && styles.loginBrandRowShort]}>
          <Image source={require('../../assets/cdrrmd-logo-transparent.png')} style={[styles.loginSeal, compactLogin && styles.loginSealCompact]} />
          <View style={styles.loginBrandRule} />
          <View>
            <Text style={[styles.loginBrand, compactLogin && styles.loginBrandCompact]}>CDRRMD</Text>
            <Text style={[styles.loginBrandSub, compactLogin && styles.loginBrandSubCompact]}>CALAMBA CITY</Text>
          </View>
        </View>

        <View style={[styles.loginPane, splitLogin && styles.loginPaneSplit, stackedTabletLogin && styles.loginPaneStackedTablet, compactLogin && styles.loginPaneCompact]}>
          {!splitLogin ? <><View pointerEvents="none" style={[styles.paneContour, styles.paneContourTop]} /><View pointerEvents="none" style={[styles.paneContour, styles.paneContourBottom]} /></> : null}
          <View style={[
            styles.loginCard,
            splitLogin && styles.loginCardSplit,
            loginDesign && splitLogin && { minHeight: Math.min(570, height * 0.6), paddingTop: 44 },
            approvedDesign && splitLogin && styles.registrationCardSplit,
            compactLogin && styles.loginCardCompact,
          ]}>
            <View style={styles.loginHeading}>
              <View style={[styles.loginHeadingIcon, compactLogin && styles.loginHeadingIconCompact]}>
                <MaterialCommunityIcons name="shield-check-outline" size={compactLogin ? 23 : 29} color="#075b9e" />
              </View>
              <View style={styles.headingCopy}>
                <Text accessibilityRole="header" style={[styles.loginTitle, compactLogin && styles.loginTitleCompact]}>{title}</Text>
                <Text style={[styles.loginSubtitle, compactLogin && styles.loginSubtitleCompact]}>{subtitle}</Text>
              </View>
            </View>
            <View style={styles.loginGoldRule} />
            {children}
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.root, wide && styles.rootWide]}>
      <ImageBackground
        source={require('../../assets/Calamba_City_Hall_(Chipeco_Ave.,_Calamba,_Laguna)(2018-08-21).jpg')}
        resizeMode="cover"
        style={[styles.hero, wide && styles.heroWide]}
        imageStyle={styles.heroImage}
      >
        <View style={styles.heroOverlay} />
        <View pointerEvents="none" style={styles.gridPattern} />
        <View style={styles.brandRow}>
          <View style={[styles.sealWrap, wide && styles.sealWrapWide]}><Image source={require('../../assets/cdrrmd-logo.png')} style={[styles.seal, wide && styles.sealWide]} /></View>
          <View style={styles.brandCopy}>
            <Text style={styles.brand}>CDRRMD</Text>
            <Text style={styles.brandSub}>CALAMBA CITY</Text>
          </View>
        </View>
        <View style={styles.heroCopy}>
          <View style={styles.accessPill}><MaterialCommunityIcons name="shield-account-outline" size={15} color="#ffe39b" /><Text style={styles.accessText}>COMMUNITY & RESPONDER ACCESS</Text></View>
          <Text style={styles.heroTitle}>Prepared communities. Coordinated response.</Text>
          <Text style={styles.heroText}>Official access for residents and authorized emergency response personnel.</Text>
        </View>
        <Text style={styles.heroFooter}>CITY DISASTER RISK REDUCTION AND MANAGEMENT DIVISION</Text>
      </ImageBackground>

      <View style={[
        styles.formPane,
        wide && styles.formPaneWide,
        !wide && { width: Math.min(Math.max(0, width - 32), 660), maxWidth: 660 },
      ]}>
        <View style={[
          styles.formBody,
          wide && styles.formBodyWide,
          wide && { maxWidth: desktopContentMaxWidth },
          centerContent && wide && styles.formBodyCentered,
        ]}>
        <View style={styles.formHeading}>
          <View style={styles.headingIcon}><MaterialCommunityIcons name="shield-check-outline" size={21} color={authColors.blue} /></View>
          <View style={styles.headingCopy}><Text accessibilityRole="header" style={styles.title}>{title}</Text><Text style={styles.subtitle}>{subtitle}</Text></View>
        </View>
        {children}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  loginRoot: { flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden', backgroundColor: '#eaf6ff' },
  loginHeroStacked: { position: 'relative', width: '100%', overflow: 'hidden', borderBottomRightRadius: 140, borderBottomWidth: 8, borderBottomColor: '#f2c43d' },
  loginHeroImage: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
  loginHeroShade: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(2, 36, 70, 0.24)' },
  loginBrandRow: { position: 'absolute', zIndex: 3, top: 42, left: '5.2%', flexDirection: 'row', alignItems: 'center', gap: 18 },
  loginBrandRowMobile: { left: 22, top: 20 },
  loginBrandRowCompact: { top: 18, left: 18, gap: 11 },
  loginBrandRowShort: { top: 12 },
  loginSeal: { width: 72, height: 72, resizeMode: 'contain' },
  loginSealCompact: { width: 50, height: 50 },
  loginBrandRule: { width: 2, height: 62, backgroundColor: 'rgba(255,255,255,0.9)' },
  loginBrand: { color: '#fff', fontSize: 40, lineHeight: 44, fontWeight: '900', letterSpacing: -1.1, textShadowColor: 'rgba(0,25,50,0.24)', textShadowRadius: 3, textShadowOffset: { width: 0, height: 2 } },
  loginBrandCompact: { fontSize: 26, lineHeight: 29, letterSpacing: -0.5 },
  loginBrandSub: { color: '#fff', marginTop: 3, fontSize: 16, lineHeight: 19, fontWeight: '600', letterSpacing: 5.5 },
  loginBrandSubCompact: { marginTop: 1, fontSize: 9, lineHeight: 12, letterSpacing: 3.1 },
  loginPane: { position: 'relative', zIndex: 2, flex: 1, minHeight: 0, justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 22, overflow: 'hidden' },
  loginPaneSplit: { width: '100%', alignItems: 'flex-end', paddingLeft: 24, paddingRight: '3%', paddingVertical: 40 },
  loginPaneStackedTablet: { justifyContent: 'flex-start', paddingTop: 56 },
  loginPaneCompact: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 10 },
  paneContour: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(27, 132, 196, 0.28)', borderRadius: 999 },
  paneContourTop: { width: 360, height: 190, right: -100, top: -110, transform: [{ rotate: '14deg' }] },
  paneContourBottom: { width: 430, height: 210, right: -105, bottom: -128, transform: [{ rotate: '-9deg' }] },
  loginCard: { width: '100%', maxWidth: 720, maxHeight: '100%', minWidth: 0, minHeight: 0, boxSizing: 'border-box', alignSelf: 'center', padding: 24, borderRadius: 24, borderWidth: 1, borderColor: 'rgba(185, 211, 229, 0.9)', backgroundColor: 'rgba(255,255,255,0.97)', shadowColor: '#063b67', shadowOpacity: 0.2, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 8 },
  loginCardSplit: { width: '47%', maxWidth: 900, maxHeight: '90%', alignSelf: 'flex-end', paddingHorizontal: 38, paddingTop: 34, paddingBottom: 30, borderRadius: 30 },
  registrationCardSplit: { width: '48%', height: '92%', maxHeight: '92%' },
  loginCardCompact: { padding: 17, borderRadius: 20 },
  loginHeading: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  loginHeadingIcon: { width: 72, height: 72, alignItems: 'center', justifyContent: 'center', borderRadius: 18, backgroundColor: '#d9efff' },
  loginHeadingIconCompact: { width: 48, height: 48, borderRadius: 14 },
  loginTitle: { color: '#061d3d', fontSize: 36, lineHeight: 42, fontWeight: '900', letterSpacing: -1 },
  loginTitleCompact: { fontSize: 25, lineHeight: 29, letterSpacing: -0.5 },
  loginSubtitle: { color: '#4b5563', marginTop: 2, fontSize: 14, lineHeight: 20 },
  loginSubtitleCompact: { fontSize: 11, lineHeight: 15 },
  loginGoldRule: { width: '100%', height: 4, marginTop: 18, marginBottom: 20, backgroundColor: '#d5a900' },
  root: { flex: 1, backgroundColor: authColors.ice },
  rootWide: { flexDirection: 'row' },
  hero: { minHeight: 166, paddingHorizontal: 18, paddingTop: 14, paddingBottom: 13, justifyContent: 'space-between', overflow: 'hidden' },
  heroWide: { width: '40%', minHeight: '100%', paddingHorizontal: 34, paddingVertical: 30 },
  heroImage: { opacity: 0.98 },
  heroOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(5, 35, 61, 0.84)' },
  gridPattern: { position: 'absolute', width: 240, height: 240, right: -75, top: -80, borderWidth: 1, borderColor: 'rgba(137, 205, 242, 0.2)', borderRadius: 120, transform: [{ scaleX: 1.3 }] },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sealWrap: { width: 62, height: 62, alignItems: 'center', justifyContent: 'center', borderRadius: 18, borderWidth: 1, borderColor: 'rgba(255,255,255,0.38)', backgroundColor: 'rgba(255,255,255,0.12)' },
  sealWrapWide: { width: 52, height: 52, borderRadius: 16 },
  seal: { width: 51, height: 51 },
  sealWide: { width: 42, height: 42 },
  brandCopy: { flex: 1 },
  brand: { color: '#fff', fontSize: 21, lineHeight: 24, fontWeight: '900', letterSpacing: -0.4 },
  brandSub: { color: '#bce1f7', fontSize: 9, lineHeight: 12, fontWeight: '900', letterSpacing: 2.1 },
  heroCopy: { maxWidth: 440, marginTop: 10 },
  accessPill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999, backgroundColor: 'rgba(6, 28, 48, 0.6)', borderWidth: 1, borderColor: 'rgba(255, 227, 155, 0.3)' },
  accessText: { color: '#ffe39b', fontSize: 8, fontWeight: '900', letterSpacing: 1.05 },
  heroTitle: { color: '#fff', maxWidth: 390, marginTop: 8, fontSize: 22, lineHeight: 27, fontWeight: '900', letterSpacing: -0.5 },
  heroText: { color: '#dcecf7', maxWidth: 420, marginTop: 6, fontSize: 11, lineHeight: 17 },
  heroFooter: { display: 'none', color: '#bcd5e5', fontSize: 8, fontWeight: '800', letterSpacing: 1.1 },
  formPane: { flex: 1, alignSelf: 'center', paddingTop: 12, paddingBottom: 10 },
  formPaneWide: { alignSelf: 'stretch', justifyContent: 'center', paddingHorizontal: 42, paddingVertical: 28 },
  formBody: { flex: 1, width: '100%', minHeight: 0 },
  formBodyWide: { alignSelf: 'center' },
  formBodyCentered: { flex: 1, justifyContent: 'center' },
  formHeading: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  headingIcon: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 13, backgroundColor: '#e3f1fa', borderWidth: 1, borderColor: '#c5dfef' },
  headingCopy: { flex: 1, minWidth: 0 },
  title: { color: authColors.ink, fontSize: 24, lineHeight: 29, fontWeight: '900', letterSpacing: -0.45 },
  subtitle: { color: authColors.muted, marginTop: 2, fontSize: 11, lineHeight: 16 },
  footer: { color: '#7a8da0', marginTop: 8, textAlign: 'center', fontSize: 9, lineHeight: 13, fontWeight: '700' },
});

