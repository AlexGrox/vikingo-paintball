import bpy, sys
argv = sys.argv[sys.argv.index('--') + 1:]
glb, outdir = argv
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=glb)
for m in bpy.data.materials:
    if not m.use_nodes: continue
    for n in m.node_tree.nodes:
        if n.type == 'TEX_IMAGE' and n.image:
            dest = [f'{l.to_node.type}:{l.to_socket.name}' for l in n.outputs[0].links]
            # seguir un nivel más (p. ej. separar canales o mapa de normales)
            further = []
            for l in n.outputs[0].links:
                for o in l.to_node.outputs:
                    for l2 in o.links: further.append(f'{l.to_node.type}.{o.name}->{l2.to_node.type}:{l2.to_socket.name}')
            print('INFO', m.name, n.image.name, n.image.colorspace_settings.name, dest, further)
            n.image.filepath_raw = f'{outdir}/{m.name}__{n.image.name}.png'; n.image.file_format = 'PNG'; n.image.save()
