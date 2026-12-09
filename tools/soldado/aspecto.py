# Paso 1 (aspecto): camuflaje recoloreado, materiales sin brillo metálico; guarda un .blend y renderiza vistas
import bpy, sys, os, math, mathutils
argv = sys.argv[sys.argv.index('--') + 1:]
glb, texdir, outdir = argv[0], argv[1], argv[2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=glb)
# texturas nuevas
for m in bpy.data.materials:
    if not m.use_nodes: continue
    nt = m.node_tree
    bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    for n in nt.nodes:
        if n.type == 'TEX_IMAGE' and n.image:
            p = os.path.join(texdir, f'{m.name}__{n.image.name}.png')
            if os.path.exists(p):
                img = bpy.data.images.load(p); img.colorspace_settings.name = n.image.colorspace_settings.name; n.image = img
                print('INFO textura nueva', m.name, os.path.basename(p))
    if bsdf:
        # sin metal (la tela brillaba como purpurina) y rugosidad mínima razonable
        for l in list(bsdf.inputs['Metallic'].links): nt.links.remove(l)
        bsdf.inputs['Metallic'].default_value = 0.0
        rl = bsdf.inputs['Roughness'].links
        if rl:
            src = rl[0].from_socket
            mx = nt.nodes.new('ShaderNodeMath'); mx.operation = 'MAXIMUM'; mx.inputs[1].default_value = 0.6 if m.name != 'Body' else 0.5
            nt.links.new(src, mx.inputs[0]); nt.links.new(mx.outputs[0], bsdf.inputs['Roughness'])
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(outdir, 'aspecto.blend'))
