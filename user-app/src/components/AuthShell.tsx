import type { ReactNode } from 'react';
import { Image, ImageBackground, StyleSheet, useWindowDimensions, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Svg, { ClipPath, Defs, G, Image as SvgImage, Path } from 'react-native-svg';
import { AppText as Text } from './Typography';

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
}: {
  children: ReactNode;
  title: string;
  subtitle: string;
  centerContent?: boolean;
  desktopContentMaxWidth?: number;
  loginDesign?: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const wide = width >= 1024;
  const splitLogin = width >= 960;
  const narrowSplitLogin = splitLogin && width < 1280;
  const stackedTabletLogin = !splitLogin && width >= 600;
  const compactLogin = width < 380 || height < 700;
  const shortLogin = !splitLogin && height < 560;
  const sourcePhotoAspectRatio = 1337 / 1177;
  const fullPhotoWidth = height * sourcePhotoAspectRatio;
  const loginHeroWidth = Math.round(narrowSplitLogin ? width * 0.52 : Math.min(width * 0.72, fullPhotoWidth));
  const showFullPhoto = !narrowSplitLogin && fullPhotoWidth <= width * 0.72;
  const loginCardWidth = Math.round(narrowSplitLogin ? Math.min(430, width * 0.42) : Math.min(620, width * 0.37));
  const curveTopX = loginHeroWidth * 0.62;
  const curveMiddleX = loginHeroWidth * 0.72;
  const curveBottomX = loginHeroWidth * 0.94;
  const loginHeroCurve = [
    `M 0 0 H ${curveTopX}`,
    `C ${loginHeroWidth * 0.8} ${height * 0.12}, ${loginHeroWidth * 0.82} ${height * 0.38}, ${curveMiddleX} ${height * 0.5}`,
    `C ${loginHeroWidth * 0.6} ${height * 0.61}, ${loginHeroWidth * 0.7} ${height * 0.82}, ${curveBottomX} ${height}`,
    'H 0 Z',
  ].join(' ');
  const loginDividerCurve = [
    `M ${curveTopX} 0`,
    `C ${loginHeroWidth * 0.8} ${height * 0.12}, ${loginHeroWidth * 0.82} ${height * 0.38}, ${curveMiddleX} ${height * 0.5}`,
    `C ${loginHeroWidth * 0.6} ${height * 0.61}, ${loginHeroWidth * 0.7} ${height * 0.82}, ${curveBottomX} ${height}`,
  ].join(' ');

  if (loginDesign) {
    return (
      <View style={[styles.loginRoot, splitLogin && styles.loginRootSplit]}>
        <View
          style={[
            styles.loginHero,
            splitLogin ? styles.loginHeroSplit : styles.loginHeroStacked,
            splitLogin && { width: loginHeroWidth },
            !splitLogin && { height: shortLogin ? 104 : Math.max(164, Math.min(238, height * 0.29)) },
          ]}
        >
          {splitLogin ? (
            <Svg width={loginHeroWidth} height={height} style={styles.loginHeroSvg}>
              <Defs>
                <ClipPath id="approved-login-hero-clip">
                  <Path d={loginHeroCurve} />
                </ClipPath>
              </Defs>
              <G clipPath="url(#approved-login-hero-clip)">
                <SvgImage
                  href={require('../../assets/calamba-city-hall-login.jpg')}
                  width={loginHeroWidth}
                  height={height}
                  preserveAspectRatio={showFullPhoto ? 'xMidYMid meet' : 'xMidYMid slice'}
                />
                <Path d={loginHeroCurve} fill="rgba(2, 36, 70, 0.13)" />
              </G>
              <Path d={loginDividerCurve} fill="none" stroke="#082f55" strokeWidth={18} />
              <Path d={loginDividerCurve} fill="none" stroke="#f2c43d" strokeWidth={10} />
            </Svg>
          ) : (
            <>
              <Image source={require('../../assets/calamba-city-hall-login.jpg')} resizeMode="cover" style={styles.loginHeroImage} />
              <View style={styles.loginHeroShade} />
            </>
          )}
          <View pointerEvents="none" style={[styles.heroContour, styles.heroContourOne]} />
          <View pointerEvents="none" style={[styles.heroContour, styles.heroContourTwo]} />
          <View style={[styles.loginBrandRow, compactLogin && styles.loginBrandRowCompact, shortLogin && styles.loginBrandRowShort]}>
            <Image source={require('../../assets/cdrrmd-logo-transparent.png')} style={[styles.loginSeal, compactLogin && styles.loginSealCompact]} />
            <View style={styles.loginBrandRule} />
            <View>
              <Text style={[styles.loginBrand, compactLogin && styles.loginBrandCompact]}>CDRRMD</Text>
              <Text style={[styles.loginBrandSub, compactLogin && styles.loginBrandSubCompact]}>CALAMBA CITY</Text>
            </View>
          </View>
        </View>

        <View style={[styles.loginPane, splitLogin && styles.loginPaneSplit, narrowSplitLogin && styles.loginPaneNarrowSplit, stackedTabletLogin && styles.loginPaneStackedTablet, compactLogin && styles.loginPaneCompact]}>
          <View pointerEvents="none" style={[styles.paneContour, styles.paneContourTop]} />
          <View pointerEvents="none" style={[styles.paneContour, styles.paneContourTopInner]} />
          <View pointerEvents="none" style={[styles.paneContour, styles.paneContourBottom]} />
          <View pointerEvents="none" style={[styles.paneContour, styles.paneContourBottomInner]} />
          <View style={[styles.loginCard, splitLogin && styles.loginCardSplit, splitLogin && { width: loginCardWidth }, narrowSplitLogin && styles.loginCardNarrowSplit, compactLogin && styles.loginCardCompact]}>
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
  loginRoot: { flex: 1, minHeight: 0, backgroundColor: '#eaf6ff' },
  loginRootSplit: { position: 'relative' },
  loginHero: { position: 'relative', overflow: 'hidden', zIndex: 2 },
  loginHeroSplit: { position: 'absolute', left: 0, top: 0, bottom: 0, minHeight: '100%', overflow: 'visible' },
  loginHeroStacked: { width: '100%', borderBottomRightRadius: 150, borderBottomWidth: 8, borderBottomColor: '#f2c43d' },
  loginHeroSvg: { ...StyleSheet.absoluteFillObject },
  loginHeroImage: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
  loginHeroShade: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(2, 36, 70, 0.13)' },
  heroContour: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(172, 221, 252, 0.27)', borderRadius: 999 },
  heroContourOne: { width: 300, height: 180, right: 18, top: -102, transform: [{ rotate: '18deg' }] },
  heroContourTwo: { width: 245, height: 142, right: 58, top: -82, transform: [{ rotate: '18deg' }] },
  loginBrandRow: { position: 'absolute', top: 42, left: 46, flexDirection: 'row', alignItems: 'center', gap: 18 },
  loginBrandRowCompact: { top: 18, left: 18, gap: 11 },
  loginBrandRowShort: { top: 12 },
  loginSeal: { width: 72, height: 72, resizeMode: 'contain' },
  loginSealCompact: { width: 50, height: 50 },
  loginBrandRule: { width: 2, height: 62, backgroundColor: 'rgba(255,255,255,0.9)' },
  loginBrand: { color: '#fff', fontSize: 40, lineHeight: 44, fontWeight: '900', letterSpacing: -1.1, textShadowColor: 'rgba(0,25,50,0.24)', textShadowRadius: 3, textShadowOffset: { width: 0, height: 2 } },
  loginBrandCompact: { fontSize: 26, lineHeight: 29, letterSpacing: -0.5 },
  loginBrandSub: { color: '#fff', marginTop: 3, fontSize: 16, lineHeight: 19, fontWeight: '600', letterSpacing: 5.5 },
  loginBrandSubCompact: { marginTop: 1, fontSize: 9, lineHeight: 12, letterSpacing: 3.1 },
  loginPane: { position: 'relative', flex: 1, minHeight: 0, justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 22, overflow: 'hidden', backgroundColor: '#eaf6ff' },
  loginPaneSplit: { width: '100%', alignItems: 'flex-end', paddingLeft: 24, paddingRight: 54, paddingVertical: 40 },
  loginPaneNarrowSplit: { paddingHorizontal: 24, paddingVertical: 24 },
  loginPaneStackedTablet: { justifyContent: 'flex-start', paddingTop: 56 },
  loginPaneCompact: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 10 },
  paneContour: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(27, 132, 196, 0.28)', borderRadius: 999 },
  paneContourTop: { width: 360, height: 190, right: -100, top: -110, transform: [{ rotate: '14deg' }] },
  paneContourTopInner: { width: 300, height: 152, right: -62, top: -92, transform: [{ rotate: '14deg' }] },
  paneContourBottom: { width: 430, height: 210, right: -105, bottom: -128, transform: [{ rotate: '-9deg' }] },
  paneContourBottomInner: { width: 350, height: 164, right: -58, bottom: -105, transform: [{ rotate: '-9deg' }] },
  loginCard: { width: '100%', maxWidth: 720, maxHeight: '100%', minHeight: 0, alignSelf: 'center', padding: 24, borderRadius: 24, borderWidth: 1, borderColor: 'rgba(185, 211, 229, 0.9)', backgroundColor: 'rgba(255,255,255,0.96)', shadowColor: '#063b67', shadowOpacity: 0.2, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 8 },
  loginCardSplit: { maxWidth: 600, alignSelf: 'flex-end', paddingHorizontal: 38, paddingTop: 34, paddingBottom: 30, borderRadius: 30 },
  loginCardNarrowSplit: { paddingHorizontal: 26, paddingTop: 28, paddingBottom: 26, borderRadius: 26 },
  loginCardCompact: { padding: 17, borderRadius: 20 },
  loginHeading: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  loginHeadingIcon: { width: 66, height: 66, alignItems: 'center', justifyContent: 'center', borderRadius: 18, backgroundColor: '#d9efff' },
  loginHeadingIconCompact: { width: 48, height: 48, borderRadius: 14 },
  loginTitle: { color: '#061d3d', fontSize: 34, lineHeight: 40, fontWeight: '900', letterSpacing: -0.9 },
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
  headingCopy: { flex: 1 },
  title: { color: authColors.ink, fontSize: 24, lineHeight: 29, fontWeight: '900', letterSpacing: -0.45 },
  subtitle: { color: authColors.muted, marginTop: 2, fontSize: 11, lineHeight: 16 },
  footer: { color: '#7a8da0', marginTop: 8, textAlign: 'center', fontSize: 9, lineHeight: 13, fontWeight: '700' },
});

