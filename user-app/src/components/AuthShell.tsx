import type { ReactNode } from 'react';
import { Image, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Svg, {
  ClipPath,
  Defs,
  G,
  Image as SvgImage,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';
import { AppText as Text } from './Typography';
import { getAuthLayout, isMobileOrTabletPlatform } from '../utils/authLayout';

export const authColors = {
  navy: '#052f58',
  navyDeep: '#03274d',
  blue: '#075f91',
  ice: '#eaf7ff',
  iceDeep: '#d9effb',
  ink: '#061d3d',
  muted: '#4d5660',
  border: '#aeb8bf',
  gold: '#f3ca3d',
  white: '#ffffff',
  danger: '#b4232d',
};

type AuthShellProps = {
  children: ReactNode;
  title: string;
  subtitle: string;
  centerContent?: boolean;
};

const cityHallAsset = require('../../assets/calamba-city-hall-login.webp');
const officialCdrrmdLogo = require('../../assets/cdrrmd-logo-transparent.png');
const REFERENCE_WIDTH = 1674;
const REFERENCE_HEIGHT = 941;

function DesktopScene({ width, height }: { width: number; height: number }) {
  const sx = width / REFERENCE_WIDTH;
  const sy = height / REFERENCE_HEIGHT;
  const referenceTransform = `scale(${sx} ${sy})`;
  const curveScale = Math.min(sx, sy);
  const desktopCurvePath = [
    `M ${974 * sx} ${-34 * sy}`,
    `C ${887 * sx} ${62 * sy} ${843 * sx} ${151 * sy} ${821 * sx} ${258 * sy}`,
    `C ${796 * sx} ${380 * sy} ${822 * sx} ${514 * sy} ${788 * sx} ${651 * sy}`,
    `C ${755 * sx} ${784 * sy} ${684 * sx} ${910 * sy} ${586 * sx} ${922 * sy}`,
    `C ${470 * sx} ${936 * sy} ${186 * sx} ${874 * sy} ${-30 * sx} ${826 * sy}`,
  ].join(' ');
  const photoLeft = -75 * sx;
  const photoTop = 95 * sy;
  const photoWidth = 960 * sx;
  const photoHeight = 845 * sy;

  return (
    <Svg pointerEvents="none" width={width} height={height} style={StyleSheet.absoluteFill}>
      <Defs>
        <LinearGradient id="desktopIce" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#f1faff" />
          <Stop offset="0.55" stopColor={authColors.ice} />
          <Stop offset="1" stopColor={authColors.iceDeep} />
        </LinearGradient>
        <LinearGradient id="desktopNavy" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={authColors.navyDeep} />
          <Stop offset="0.23" stopColor="#075f91" />
          <Stop offset="0.58" stopColor="#064b78" />
          <Stop offset="1" stopColor={authColors.navyDeep} />
        </LinearGradient>
        <LinearGradient id="photoSeamBlend" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#075986" stopOpacity="0.72" />
          <Stop offset="0.42" stopColor="#075986" stopOpacity="0.18" />
          <Stop offset="1" stopColor="#075986" stopOpacity="0" />
        </LinearGradient>
        <ClipPath id="desktopPhotoClip">
          <Path
            transform={referenceTransform}
            d="M0 198 L836 198 C812 336 824 505 790 650 C760 778 694 875 586 922 C390 934 179 858 0 832 Z"
          />
        </ClipPath>
      </Defs>

      <Rect width={width} height={height} fill="url(#desktopIce)" />
      <Path
        transform={referenceTransform}
        d="M0 0 H956 C883 76 836 153 814 258 C786 389 822 535 784 674 C750 798 679 884 586 941 H0 Z"
        fill="url(#desktopNavy)"
      />

      <G transform={referenceTransform} fill="none" stroke="rgba(179,224,247,0.24)" strokeWidth="1.2">
        <Path d="M555 -10 C603 68 629 147 706 161 C776 173 810 99 842 26" />
        <Path d="M590 -12 C627 50 651 126 711 133 C766 140 793 80 818 18" />
        <Path d="M624 -10 C650 37 671 101 717 106 C756 109 778 66 796 17" />
        <Path d="M1324 -8 C1345 66 1394 143 1486 159 C1575 175 1621 113 1685 92" />
        <Path d="M1362 -8 C1384 50 1421 116 1493 130 C1568 145 1614 94 1683 72" />
        <Path d="M1402 -9 C1422 36 1451 89 1505 100 C1565 112 1607 74 1680 51" />
        <Path d="M1437 -9 C1455 25 1479 66 1517 73 C1568 83 1608 57 1680 33" />
        <Path d="M1190 952 C1230 874 1290 822 1381 817 C1479 811 1549 868 1687 753" />
        <Path d="M1246 951 C1280 894 1324 855 1392 851 C1486 845 1544 898 1684 788" />
        <Path d="M1302 952 C1330 915 1362 886 1402 884 C1490 879 1547 925 1684 827" />
        <Path d="M1356 952 C1377 929 1396 913 1420 912 C1497 908 1552 946 1683 866" />
        <Path d="M-20 918 C61 851 129 858 199 908 C238 936 269 947 310 951" />
        <Path d="M-18 948 C55 888 111 891 175 931 C193 943 212 949 233 953" />
      </G>

      <SvgImage
        href={cityHallAsset}
        x={photoLeft}
        y={photoTop}
        width={photoWidth}
        height={photoHeight}
        preserveAspectRatio="xMidYMid meet"
        clipPath="url(#desktopPhotoClip)"
      />
      <Rect
        transform={referenceTransform}
        x="0"
        y="198"
        width="850"
        height="154"
        fill="url(#photoSeamBlend)"
        clipPath="url(#desktopPhotoClip)"
      />

      <G fill="none" strokeLinecap="round" strokeLinejoin="round" shapeRendering="geometricPrecision">
        <Path
          d={desktopCurvePath}
          stroke={authColors.navyDeep}
          strokeWidth={48 * curveScale}
        />
        <Path
          d={desktopCurvePath}
          stroke={authColors.gold}
          strokeWidth={26 * curveScale}
        />
      </G>
    </Svg>
  );
}

function MobileScene({ width, height, compact, decorativeEdge }: { width: number; height: number; compact: boolean; decorativeEdge: boolean }) {
  const brandHeight = compact ? 60 : 76;
  const availablePhotoHeight = Math.min(
    width / (2000 / 1761),
    height * (compact ? 0.22 : 0.3),
    compact ? 190 : 320,
  );
  const photoBottom = brandHeight + availablePhotoHeight;
  const sceneHeight = photoBottom + (decorativeEdge ? (compact ? 14 : 20) : 0);
  const clipPath = decorativeEdge
    ? `M0 0 H${width} V${photoBottom - 10} Q${width * 0.72} ${photoBottom + 8} 0 ${photoBottom - 4} Z`
    : `M0 0 H${width} V${photoBottom} H0 Z`;
  const boundaryPath = `M${width} ${photoBottom - 10} Q${width * 0.72} ${photoBottom + 8} 0 ${photoBottom - 4}`;

  return (
    <View style={{ height: sceneHeight }}>
      <Svg pointerEvents="none" width={width} height={sceneHeight} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="mobileNavy" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={authColors.navyDeep} />
            <Stop offset="1" stopColor="#075986" />
          </LinearGradient>
          <LinearGradient id="mobilePhotoOverlay" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={authColors.navyDeep} stopOpacity="0.5" />
            <Stop offset="0.5" stopColor={authColors.navyDeep} stopOpacity="0.16" />
            <Stop offset="1" stopColor={authColors.navyDeep} stopOpacity="0.42" />
          </LinearGradient>
          <ClipPath id="mobilePhotoClip"><Path d={clipPath} /></ClipPath>
        </Defs>
        <Rect width={width} height={sceneHeight} fill="url(#mobileNavy)" />
        <SvgImage
          href={cityHallAsset}
          x={0}
          y={0}
          width={width}
          height={photoBottom}
          opacity={0.82}
          preserveAspectRatio="xMidYMid slice"
          clipPath="url(#mobilePhotoClip)"
        />
        <Rect width={width} height={photoBottom} fill="url(#mobilePhotoOverlay)" clipPath="url(#mobilePhotoClip)" />
        {decorativeEdge ? <>
          <Path d={boundaryPath} fill="none" stroke={authColors.navyDeep} strokeWidth="24" />
          <Path d={boundaryPath} fill="none" stroke={authColors.gold} strokeWidth="12" />
        </> : null}
      </Svg>
      <Brand wide={false} compact={compact} />
    </View>
  );
}

function FormContours() {
  return (
    <Svg pointerEvents="none" width="100%" height="100%" style={StyleSheet.absoluteFill}>
      <G fill="none" stroke="rgba(7,95,145,0.19)" strokeWidth="1">
        <Path d="M260 -10 C310 20 318 58 374 72 C421 84 455 57 500 45" />
        <Path d="M288 -10 C327 17 338 45 379 55 C417 64 449 43 491 30" />
        <Path d="M184 800 C241 732 309 724 372 762 C429 797 468 784 520 735" />
        <Path d="M226 820 C270 767 321 760 370 790 C414 817 453 806 504 765" />
      </G>
    </Svg>
  );
}

export function AuthShell({ children, title, subtitle, centerContent = false }: AuthShellProps) {
  const { width, height } = useWindowDimensions();
  const layout = getAuthLayout(width, height);
  const mobileOrTablet = isMobileOrTabletPlatform(
    Platform.OS,
    typeof navigator === 'undefined' ? undefined : navigator,
  );
  const wide = layout.wide && !mobileOrTablet;
  const compactMobile = layout.compactMobile;
  const referenceScale = Math.min(width / REFERENCE_WIDTH, height / REFERENCE_HEIGHT);
  const loginWidth = Math.min(735, 735 * referenceScale);
  const loginHeight = Math.min(width < 1100 ? 650 : 568, height - 48);
  const registerWidth = Math.min(735, Math.max(620, 735 * referenceScale));
  const registerHeight = Math.min(850, height * 0.86);

  if (!wide) {
    return (
      <SafeAreaView style={styles.rootMobile} edges={['top', 'bottom', 'left', 'right']}>
        <MobileScene width={width} height={height} compact={compactMobile} decorativeEdge={!mobileOrTablet} />
        <View style={[styles.mobileFormPane, compactMobile && styles.mobileFormPaneCompact]}>
          <FormContours />
          <View style={[styles.formCard, styles.formCardMobile, compactMobile && styles.formCardMobileCompact]}>
            <Heading title={title} subtitle={subtitle} wide={false} denseMobile={compactMobile} />
            <View style={styles.mobileChildren}>{children}</View>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.rootWide}>
      <DesktopScene width={width} height={height} />
      <Brand wide compact={false} />
      <View style={styles.formPaneWide}>
        <View
          style={[
            styles.formCard,
            centerContent ? styles.loginCardWide : styles.registerCardWide,
            { width: centerContent ? loginWidth : registerWidth, height: centerContent ? loginHeight : registerHeight },
          ]}
        >
          <Heading title={title} subtitle={subtitle} wide compact={!centerContent} />
          <View style={[styles.childrenWide, centerContent && styles.loginChildrenWide]}>{children}</View>
        </View>
      </View>
    </View>
  );
}

function Brand({ wide, compact }: { wide: boolean; compact: boolean }) {
  return (
    <View style={[styles.brandRow, wide ? styles.brandRowWide : styles.brandRowMobile, compact && styles.brandRowMobileCompact]}>
      <Image source={officialCdrrmdLogo} resizeMode="contain" style={[styles.seal, wide ? styles.sealWide : styles.sealMobile, compact && styles.sealMobileCompact]} />
      <View style={[styles.brandDivider, !wide && styles.brandDividerMobile]} />
      <View style={styles.brandCopy}>
        <Text style={[styles.brand, !wide && styles.brandMobile]}>CDRRMD</Text>
        <Text style={[styles.brandSub, !wide && styles.brandSubMobile]}>CALAMBA CITY</Text>
      </View>
    </View>
  );
}

function Heading({ title, subtitle, wide, compact = false, denseMobile = false }: { title: string; subtitle: string; wide: boolean; compact?: boolean; denseMobile?: boolean }) {
  return (
    <View style={[styles.headingArea, wide && styles.headingAreaWide, compact && styles.headingAreaCompact, denseMobile && styles.headingAreaDenseMobile]}>
      <View style={styles.formHeading}>
        <View style={[styles.headingIcon, wide && styles.headingIconWide, compact && styles.headingIconCompact, denseMobile && styles.headingIconDenseMobile]}>
          <MaterialCommunityIcons name="shield-check-outline" size={denseMobile ? 21 : compact ? 30 : wide ? 34 : 25} color={authColors.blue} />
        </View>
        <View style={styles.headingCopy}>
          <Text accessibilityRole="header" style={[styles.title, wide && styles.titleWide, compact && styles.titleCompact, denseMobile && styles.titleDenseMobile]}>{title}</Text>
          <Text numberOfLines={wide ? undefined : 2} style={[styles.subtitle, wide && styles.subtitleWide, compact && styles.subtitleCompact, denseMobile && styles.subtitleDenseMobile]}>{subtitle}</Text>
        </View>
      </View>
      <View style={[styles.goldRule, compact && styles.goldRuleCompact, denseMobile && styles.goldRuleDenseMobile]} />
    </View>
  );
}

const styles = StyleSheet.create({
  rootWide: { flex: 1, minHeight: 0, overflow: 'hidden', backgroundColor: authColors.ice },
  brandRow: { position: 'absolute', zIndex: 2, flexDirection: 'row', alignItems: 'center' },
  brandRowWide: { left: '5.9%', top: '4.4%', gap: 20 },
  brandRowMobile: { left: 20, right: 12, top: 17, gap: 12 },
  brandRowMobileCompact: { left: 14, top: 8, gap: 9 },
  brandCopy: { flexShrink: 1, minWidth: 0 },
  seal: { backgroundColor: 'transparent' },
  sealWide: { width: 92, height: 92 },
  sealMobile: { width: 52, height: 52 },
  sealMobileCompact: { width: 44, height: 44 },
  brandDivider: { width: 3, height: 76, marginLeft: -3, marginRight: 12, backgroundColor: 'rgba(255,255,255,0.96)' },
  brandDividerMobile: { width: 2, height: 50, marginLeft: -2, marginRight: 0 },
  brand: { color: '#fff', fontSize: 48, lineHeight: 53, fontWeight: '800', letterSpacing: -1.25 },
  brandMobile: { fontSize: 27, lineHeight: 31, letterSpacing: -0.7 },
  brandSub: { color: '#fff', fontSize: 20, lineHeight: 27, fontWeight: '400', letterSpacing: 5.3 },
  brandSubMobile: { fontSize: 11, lineHeight: 16, letterSpacing: 3.2 },
  formPaneWide: { position: 'absolute', left: '53.1%', right: '3%', top: '2.4%', bottom: 0, alignItems: 'center', justifyContent: 'center' },
  formCard: { overflow: 'hidden', borderWidth: 1, borderColor: '#c9d7df', backgroundColor: 'rgba(255,255,255,0.975)', shadowColor: authColors.navyDeep, shadowOpacity: 0.18, shadowRadius: 22, shadowOffset: { width: 0, height: 10 }, elevation: 8 },
  loginCardWide: { borderRadius: 34, paddingHorizontal: 39, paddingTop: 31, paddingBottom: 28 },
  registerCardWide: { borderRadius: 30, paddingHorizontal: 34, paddingTop: 25, paddingBottom: 22 },
  headingArea: { marginBottom: 17 },
  headingAreaWide: { marginBottom: 23 },
  headingAreaCompact: { marginBottom: 15 },
  headingAreaDenseMobile: { marginBottom: 10 },
  formHeading: { flexDirection: 'row', alignItems: 'center', gap: 17 },
  headingIcon: { width: 55, height: 55, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: '#d9effc' },
  headingIconWide: { width: 77, height: 77, borderRadius: 19 },
  headingIconCompact: { width: 66, height: 66, borderRadius: 17 },
  headingIconDenseMobile: { width: 44, height: 44, borderRadius: 13 },
  headingCopy: { flex: 1, minWidth: 0 },
  title: { color: authColors.ink, fontSize: 25, lineHeight: 30, fontWeight: '800', letterSpacing: -0.65 },
  titleWide: { fontSize: 39, lineHeight: 45, letterSpacing: -1.45 },
  titleCompact: { fontSize: 34, lineHeight: 40, letterSpacing: -1.15 },
  titleDenseMobile: { fontSize: 21, lineHeight: 25, letterSpacing: -0.45 },
  subtitle: { flexShrink: 1, maxWidth: '100%', color: authColors.muted, marginTop: 2, fontSize: 11, lineHeight: 17 },
  subtitleWide: { marginTop: 2, fontSize: 15, lineHeight: 22 },
  subtitleCompact: { fontSize: 14, lineHeight: 20 },
  subtitleDenseMobile: { fontSize: 10, lineHeight: 14 },
  goldRule: { height: 4, marginTop: 20, backgroundColor: '#c7a900' },
  goldRuleCompact: { marginTop: 14 },
  goldRuleDenseMobile: { height: 3, marginTop: 10 },
  childrenWide: { flex: 1, minHeight: 0, alignSelf: 'stretch' },
  loginChildrenWide: { justifyContent: 'flex-start' },
  rootMobile: { flex: 1, minHeight: 0, backgroundColor: authColors.ice },
  mobileFormPane: { flex: 1, minHeight: 0, marginTop: -1, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12, overflow: 'hidden', backgroundColor: authColors.ice },
  mobileFormPaneCompact: { paddingHorizontal: 8, paddingTop: 7, paddingBottom: 8 },
  formCardMobile: { flex: 1, width: 'auto', minHeight: 0, alignSelf: 'stretch', borderRadius: 23, paddingHorizontal: 17, paddingTop: 17, paddingBottom: 13 },
  formCardMobileCompact: { borderRadius: 18, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 9 },
  mobileChildren: { flex: 1, minHeight: 0, alignSelf: 'stretch' },
});
