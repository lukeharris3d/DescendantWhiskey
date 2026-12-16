window.addEventListener("DOMContentLoaded", async () => {
    // =========================================================
    // CAMERA SETTINGS (Edit position & target here)
    // =========================================================
    const CAMERA_POSITION = new BABYLON.Vector3(0, 0.25, -0.8);
    const CAMERA_TARGET   = new BABYLON.Vector3(0, 0.15, 0);
    const TURNTABLE_SPEED = 0.35; // Radians/sec (negative reverses direction, 0 pauses)

    // =========================================================
    // ASSET URLS
    // =========================================================
    const GLB_BASE_URL = "https://raw.githubusercontent.com/lukeharris3d/DescendantWhiskey/main/public/assets/";
    const GLB_FILENAME = "bottle.glb";
    const HDR_URL      = "https://raw.githubusercontent.com/lukeharris3d/DescendantWhiskey/main/public/assets/bar.hdr";

    // =========================================================
    // ENGINE & SCENE
    // =========================================================
    const canvas = document.getElementById("renderCanvas");
    const engine = new BABYLON.Engine(canvas, true, {
        preserveDrawingBuffer: true,
        stencil: true,
        antialias: true
    });

    const scene = new BABYLON.Scene(engine);
    scene.clearColor = new BABYLON.Color4(0, 0, 0, 1); // Pure black background

    // =========================================================
    // TURNTABLE CAMERA
    // =========================================================
    const camera = new BABYLON.ArcRotateCamera(
        "turntableCam",
        0,
        Math.PI / 2,
        1,
        CAMERA_TARGET.clone(),
        scene
    );
    camera.setPosition(CAMERA_POSITION.clone());
    camera.setTarget(CAMERA_TARGET.clone());
    camera.attachControl(canvas, true);

    camera.minZ = 0.01;
    camera.wheelPrecision = 80;
    camera.panningSensibility = 200;

    // Enable smooth turntable auto-rotation
    camera.useAutoRotationBehavior = true;
    camera.autoRotationBehavior.idleRotationSpeed = TURNTABLE_SPEED;
    camera.autoRotationBehavior.idleRotationWaitTime = 500;   // ms to wait after mouse drag
    camera.autoRotationBehavior.idleRotationSpinupTime = 1000;

    // =========================================================
    // HDR ENVIRONMENT (bar.hdr)
    // =========================================================
    const hdrTexture = new BABYLON.HDRCubeTexture(
        HDR_URL,
        scene,
        512,   // Cubemap face resolution
        false, // noMipmap
        true,  // generateHarmonics
        false, // gammaSpace (false = linear HDR)
        true   // prefilterOnLoad
    );
    scene.environmentTexture = hdrTexture;

    // =========================================================
    // GLSL REALISTIC GLASS SHADER
    // =========================================================
    const vertexSource = `
        precision highp float;

        attribute vec3 position;
        attribute vec3 normal;

        uniform mat4 world;
        uniform mat4 worldViewProjection;

        varying vec3 vPositionW;
        varying vec3 vNormalW;

        void main(void) {
            vec4 worldPos = world * vec4(position, 1.0);
            vPositionW = worldPos.xyz;
            vNormalW = normalize((world * vec4(normal, 0.0)).xyz);
            gl_Position = worldViewProjection * vec4(position, 1.0);
        }
    `;

    const fragmentSource = `
        precision highp float;

        varying vec3 vPositionW;
        varying vec3 vNormalW;

        uniform vec3 cameraPosition;
        uniform samplerCube envCube;
        uniform float ior;
        uniform float dispersion;
        uniform float exposure;
        uniform vec3 glassTint;
        uniform vec3 lightDir;

        // ACES Filmic tone mapping for linear HDR cubemap values
        vec3 acesToneMap(vec3 x) {
            float a = 2.51;
            float b = 0.03;
            float c = 2.43;
            float d = 0.59;
            float e = 0.14;
            return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
        }

        void main(void) {
            vec3 N = normalize(vNormalW);
            vec3 I = normalize(vPositionW - cameraPosition); // Incident ray
            vec3 V = -I;                                     // Surface-to-camera

            // Schlick's Fresnel approximation
            float f0 = pow((1.0 - ior) / (1.0 + ior), 2.0);
            float cosTheta = clamp(dot(V, N), 0.0, 1.0);
            float fresnel = f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);

            // Environment reflection
            vec3 R = reflect(I, N);
            vec3 reflectedColor = textureCube(envCube, R).rgb;

            // Chromatic refraction (RGB dispersion)
            float etaR = 1.0 / max(1.0, ior - dispersion);
            float etaG = 1.0 / ior;
            float etaB = 1.0 / (ior + dispersion);

            vec3 refrDirR = refract(I, N, etaR);
            vec3 refrDirG = refract(I, N, etaG);
            vec3 refrDirB = refract(I, N, etaB);

            // Fall back to reflection on total internal reflection
            float r = (length(refrDirR) > 0.0) ? textureCube(envCube, refrDirR).r : reflectedColor.r;
            float g = (length(refrDirG) > 0.0) ? textureCube(envCube, refrDirG).g : reflectedColor.g;
            float b = (length(refrDirB) > 0.0) ? textureCube(envCube, refrDirB).b : reflectedColor.b;

            vec3 refractedColor = vec3(r, g, b) * glassTint;

            // Specular highlight
            vec3 L = normalize(lightDir);
            vec3 H = normalize(L + V);
            float spec = pow(max(dot(N, H), 0.0), 256.0) * 1.5;

            // Combine linear HDR color, apply tone mapping & sRGB gamma
            vec3 hdrColor = mix(refractedColor, reflectedColor, fresnel) + vec3(spec);
            vec3 mapped = acesToneMap(hdrColor * exposure);
            vec3 srgbColor = pow(mapped, vec3(1.0 / 2.2));

            gl_FragColor = vec4(srgbColor, 1.0);
        }
    `;

    const glassMat = new BABYLON.ShaderMaterial(
        "glslGlass",
        scene,
        {
            vertexSource: vertexSource,
            fragmentSource: fragmentSource
        },
        {
            attributes: ["position", "normal"],
            uniforms: [
                "world",
                "worldViewProjection",
                "cameraPosition",
                "ior",
                "dispersion",
                "exposure",
                "glassTint",
                "lightDir"
            ],
            samplers: ["envCube"]
        }
    );

    glassMat.setTexture("envCube", hdrTexture);
    glassMat.setFloat("ior", 1.52);        // Standard flint/crown glass IOR
    glassMat.setFloat("dispersion", 0.03); // Subtle chromatic edge split
    glassMat.setFloat("exposure", 1.1);    // Adjust HDR brightness
    glassMat.setColor3("glassTint", new BABYLON.Color3(0.94, 0.98, 0.96));
    glassMat.setVector3("lightDir", new BABYLON.Vector3(0.4, 0.85, -0.5));

    // =========================================================
    // LOAD GLB & APPLY SHADER TO "bottle"
    // =========================================================
    try {
        const result = await BABYLON.SceneLoader.ImportMeshAsync(
            "",
            GLB_BASE_URL,
            GLB_FILENAME,
            scene
        );

        const bottle = scene.getMeshByName("bottle");
        if (bottle && bottle.getTotalVertices() > 0) {
            bottle.material = glassMat;
        } else {
            // Fallback in case "bottle" is a TransformNode wrapping child primitives
            result.meshes.forEach((mesh) => {
                if (mesh !== result.meshes[0] && mesh.getTotalVertices() > 0) {
                    mesh.material = glassMat;
                }
            });
        }
    } catch (err) {
        console.error("Failed to load bottle.glb:", err);
    }

    // =========================================================
    // RENDER LOOP & RESIZE
    // =========================================================
    engine.runRenderLoop(() => {
        scene.render();
    });

    window.addEventListener("resize", () => {
        engine.resize();
    });
});
