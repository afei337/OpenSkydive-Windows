// The onboarding backdrop: a warm glow rising from the bottom edge, drawn in ASCII glyphs.
// A Metal port of the `rise` field, glyph and composite passes of React Bits `GradientASCII`
// (MIT, David Haz, https://reactbits.dev), for SwiftUI `colorEffect`. Coordinates follow WebGL:
// uv and pixel positions grow upward. The pointer scramble is left out; the halo is the glyph layer
// at a constant mean coverage instead of a blurred render target. app/build.sh compiles this file
// into Contents/Resources/OnboardingASCII.metallib.
#include <metal_stdlib>
#include <SwiftUI/SwiftUI_Metal.h>
using namespace metal;

namespace onboarding_ascii {

struct Params {
    float2 size;
    float aspect;
    float time;
    float glyphTime;
    float intro;
    float scale;
    float softness;
    float flow;
    float variation;
    float cell;
    float density;
    float opacity;
    float flicker;
    float gradient;
    float glow;
    float count;
    float centerX;
    float3 ramp[4];
};

float hash12(float2 p) {
    float3 q = fract(float3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

float2 hash22(float2 p) {
    float3 q = fract(float3(p.xyx) * float3(0.1031, 0.103, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.xx + q.yz) * q.zy) * 2.0 - 1.0;
}

float noise(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = dot(hash22(i), f);
    float b = dot(hash22(i + float2(1.0, 0.0)), f - float2(1.0, 0.0));
    float c = dot(hash22(i + float2(0.0, 1.0)), f - float2(0.0, 1.0));
    float d = dot(hash22(i + float2(1.0, 1.0)), f - float2(1.0, 1.0));
    return 0.5 + 0.5 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float3 labToRgb(float3 lab) {
    float l = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
    float m = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
    float s = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
    l = l * l * l;
    m = m * m * m;
    s = s * s * s;
    return float3(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
                  -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
                  -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}

float3 encode(float3 c) {
    c = clamp(c, 0.0, 1.0);
    return mix(c * 12.92, 1.055 * pow(c, float3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// An ellipse that rises from below the bottom edge and breathes; `centerX` slides it sideways.
float rise(float2 p, thread const Params &u, thread float &order) {
    float wide = max(u.aspect, 0.9);
    float2 center = float2(u.centerX + 0.05 * sin(u.time * 0.45) * wide, -0.7);
    float2 radius = float2(0.82 * wide, 0.64 * (1.0 + 0.04 * sin(u.time * 0.8)));
    float d = length((p - center) / radius);
    order = clamp((d - 0.2) * 1.3, 0.0, 1.0);
    return clamp(pow(clamp(1.0 - d, 0.0, 1.0), mix(0.6, 1.15, u.softness)) * 1.35, 0.0, 1.0);
}

// The four OKLab stops, outermost first, and the field's alpha.
float4 tone(float t, thread const Params &u) {
    float x = smoothstep(0.3, 1.0, t) * 3.0;
    int i = min(int(floor(x)), 2);
    return float4(mix(u.ramp[i], u.ramp[i + 1], x - float(i)), smoothstep(0.0, 0.38, t));
}

// The field pass: premultiplied colour in rgb/a, the intro reveal in `reveal`.
float4 field(float2 uv, thread const Params &u, thread float &reveal) {
    float2 p = (uv - 0.5) * float2(u.aspect, 1.0);
    float2 q = p / u.scale;
    float2 seed = float2(u.variation * 3.17, u.variation * 1.91);
    float2 warp = float2(noise(q * 1.6 + seed + float2(0.0, u.time * 0.3)),
                         noise(q * 1.6 + seed.yx + float2(4.3, -u.time * 0.24))) - 0.5;
    q += warp * u.flow * 0.18;
    float order = 0.0;
    float shape = rise(q, u, order);
    reveal = clamp((u.intro * 1.45 - order) / 0.45, 0.0, 1.0);
    reveal = reveal * reveal * (3.0 - 2.0 * reveal);
    float4 mixed = tone(clamp(shape * mix(0.7, 1.0, reveal), 0.0, 1.0), u);
    float alpha = mixed.a * reveal;
    return float4(encode(labToRgb(mixed.rgb)) * alpha, alpha);
}

// One glyph cell. `coverageOverride` < 0 samples the atlas; otherwise it stands in for the halo's
// mean coverage.
float4 glyphAt(float2 px, thread const Params &u, texture2d<half> atlas, float coverageOverride) {
    float2 cellSize = float2(u.cell * 0.6, u.cell);
    float2 offset = (u.size - ceil(u.size / cellSize) * cellSize) / 2.0;
    float2 coord = (px - offset) / cellSize;
    float2 cell = floor(coord);
    float2 local = coord - cell;
    float2 uv = clamp(((cell + 0.5) * cellSize + offset) / u.size, float2(0.0), float2(1.0));
    float reveal = 1.0;
    float4 f = field(uv, u, reveal);
    float value = dot(f.rgb, float3(0.2126, 0.7152, 0.0722));
    float pick = hash12(cell + u.variation * 7.31);
    float level = hash12(cell * 1.73 + 4.1 + u.variation);
    float tick = floor(u.glyphTime * 9.0 + level * 9.0);
    float wobble = (hash12(cell * 2.31 + tick * 17.7) - 0.5) * u.flicker * 0.4 + (level - 0.5) * 0.1;
    float glyphTone = clamp(pow(value, 0.75) + wobble, 0.0, 1.0);
    float index = floor(glyphTone * (u.count - 1.0) + 0.5);
    float decode = 1.0 - reveal;
    if (decode > 0.02) {
        float frame = floor(u.glyphTime * 20.0);
        if (hash12(cell * 3.7 + frame * 5.3) < decode * 1.25)
            index = 1.0 + floor(hash12(cell + frame * 1.37) * (u.count - 1.0));
    }
    float present = step(pick, u.density * mix(1.0, 0.3 + glyphTone * 1.1, 0.55));
    float cutoff = smoothstep(0.03, 0.1, value);
    float coverage = coverageOverride;
    if (coverage < 0.0) {
        constexpr sampler linear(filter::linear, address::clamp_to_edge);
        coverage = float(atlas.sample(linear, float2((index + local.x) / u.count, 1.0 - local.y)).a);
    }
    float alpha = u.opacity * present * cutoff * coverage * mix(1.0, 0.35 + 0.65 * level, 0.55);
    float3 light = f.rgb * 0.55 + float3(0.03) * f.a;
    return float4(light * alpha, 0.6 * f.a * alpha);
}

} // namespace onboarding_ascii

[[ stitchable ]] half4 onboardingASCII(float2 position, half4 color, float2 size, float3 clock,
                                       float4 shape, float4 glyphs, float4 finish,
                                       float3 ramp0, float3 ramp1, float3 ramp2, float3 ramp3,
                                       texture2d<half> atlas) {
    using namespace onboarding_ascii;
    Params u;
    u.size = size;
    u.aspect = size.x / max(size.y, 1.0);
    u.time = clock.x;
    u.glyphTime = clock.y;
    u.intro = clock.z;
    u.scale = shape.x;
    u.softness = shape.y;
    u.flow = shape.z;
    u.variation = shape.w;
    u.cell = glyphs.x;
    u.density = glyphs.y;
    u.opacity = glyphs.z;
    u.flicker = glyphs.w;
    u.gradient = finish.x;
    u.glow = finish.y;
    u.count = max(finish.z, 2.0);
    u.centerX = finish.w;
    u.ramp[0] = ramp0;
    u.ramp[1] = ramp1;
    u.ramp[2] = ramp2;
    u.ramp[3] = ramp3;

    float2 px = float2(position.x, size.y - position.y);
    float reveal = 1.0;
    float4 result = field(px / size, u, reveal) * u.gradient
        + glyphAt(px, u, atlas, -1.0)
        + glyphAt(px, u, atlas, 0.25) * u.glow;
    result.a = clamp(result.a, 0.0, 1.0);
    result.rgb = clamp(result.rgb, 0.0, result.a);
    return half4(result);
}
