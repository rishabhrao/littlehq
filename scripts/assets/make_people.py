"""Generate CC0 office people with MPFB2 + MakeHuman CC0 assets. Run: blender -b --factory-startup --python make_people.py -- OUTDIR"""
import sys, os, importlib
import bpy
import addon_utils
addon_utils.enable("bl_ext.user_default.mpfb", default_set=True)

def dyn(pkg, key):
    for amod in list(sys.modules):
        if amod.endswith(pkg):
            return getattr(importlib.import_module(amod), key)
    raise ValueError(pkg)

HumanService = dyn("mpfb.services.humanservice", "HumanService")
AssetService = dyn("mpfb.services.assetservice", "AssetService")
ExportService = dyn("mpfb.services.exportservice", "ExportService")
ObjectService = dyn("mpfb.services.objectservice", "ObjectService")
TargetService = dyn("mpfb.services.targetservice", "TargetService")

OUT = sys.argv[sys.argv.index("--") + 1]
os.makedirs(OUT, exist_ok=True)

def race(a, c, f):
    return {"asian": a, "caucasian": c, "african": f}

PEOPLE = [
    # name, gender, age, weight, muscle, height, race, skin, hair, eyebrows, eyes, clothes
    ("exec_m1", 1.0, .52, .5, .55, .6, race(0, 1, 0), "middleage_caucasian_male", "short02", "eyebrow001", "brown", ["toigo_male_suit_tie_and_jacket", "shoes03"]),
    ("exec_f1", 0.0, .45, .45, .5, .55, race(0, 0, 1), "young_african_female", "bob02", "eyebrow010", "brown", ["toigo_female_suit", "toigo_ballet_flats"]),
    ("eng_m2", 1.0, .4, .55, .5, .5, race(1, 0, 0), "young_asian_male", "short04", "eyebrow003", "brown", ["male_casualsuit03", "shoes02"]),
    ("eng_f2", 0.0, .42, .5, .5, .5, race(0, 1, 0), "young_caucasian_female", "ponytail01", "eyebrow008", "bluegreen", ["female_elegantsuit01", "toigo_flats"]),
    ("exec_m3", 1.0, .62, .58, .5, .55, race(0, 0, 1), "middleage_african_male", "short01", "eyebrow002", "brown", ["toigo_male_suit_3", "shoes01"]),
    ("eng_f3", 0.0, .5, .5, .5, .52, race(1, 0, 0), "middleage_asian_female", "bob01", "eyebrow009", "brown", ["female_elegantsuit01", "toigo_ballet_flats"]),
    ("eng_m4", 1.0, .45, .5, .5, .62, race(0, 1, 0), "young_caucasian_male", "short03", "eyebrow004", "blue", ["toigo_male_double-breasted_suit", "shoes03"]),
    ("exec_f4", 0.0, .55, .5, .5, .58, race(0, .4, .6), "middleage_african_female", "braid01", "eyebrow011", "brown", ["toigo_female_double-breasted_suit", "toigo_flats"]),
]

def find(fname, sub):
    p = AssetService.find_asset_absolute_path(fname, asset_subdir=sub)
    if p is None:
        print("MISSING", sub, fname)
    return p

def shrink_images(limit=2048):
    for image in bpy.data.images:
        lim = limit if any(k in image.name.lower() for k in ("skin", "litsphere", "young", "middleage", "old")) else 1024
        if "normal" in image.name.lower() or "bump" in image.name.lower() or "norm" in image.name.lower():
            lim = 1024
        if image.size[0] > lim or image.size[1] > lim:
            limit_now = lim
            w, h = image.size
            s = limit_now / max(w, h)
            image.scale(max(1, int(w * s)), max(1, int(h * s)))

for (name, gender, age, weight, muscle, height, rc, skin, hair, brows, eyes, clothes) in PEOPLE:
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.armatures):
        for block in list(coll):
            coll.remove(block)
    macro = TargetService.get_default_macro_info_dict()
    macro.update({"gender": gender, "age": age, "weight": weight, "muscle": muscle, "height": height, "proportions": .7, "race": rc})
    basemesh = HumanService.create_human(macro_detail_dict=macro)
    HumanService.set_character_skin(find(skin + ".mhmat", "skins"), basemesh, skin_type="GAMEENGINE")
    HumanService.add_builtin_rig(basemesh, "game_engine")
    items = [("eyes", eyes + ".mhmat", None), ("eyes", "low-poly.mhclo", "Eyes"), ("eyebrows", brows + ".mhclo", "Eyebrows"),
             ("eyelashes", "eyelashes01.mhclo", "Eyelashes"), ("hair", hair + ".mhclo", "Hair")]
    items += [("clothes", c + ".mhclo", "Clothes") for c in clothes]
    for sub, fname, atype in items:
        if atype is None:
            continue
        path = find(fname, sub)
        if path:
            HumanService.add_mhclo_asset(path, basemesh, asset_type=atype, subdiv_levels=0, material_type="GAMEENGINE")
    root = ExportService.create_character_copy(basemesh, name_suffix="_x")
    xb = ObjectService.find_object_of_type_amongst_nearest_relatives(root, "Basemesh")
    ExportService.bake_modifiers_remove_helpers(xb, bake_masks=True, bake_subdiv=False, remove_helpers=True, also_proxy=True)
    # drop originals
    keep = {root} | set(ObjectService.get_list_of_children(root))
    for obj in list(bpy.data.objects):
        if obj not in keep:
            bpy.data.objects.remove(obj, do_unlink=True)
    for obj in keep:
        if obj.type == "MESH":
            if obj.data.shape_keys:
                bpy.context.view_layer.objects.active = obj
                bpy.ops.object.select_all(action="DESELECT"); obj.select_set(True)
                bpy.ops.object.shape_key_remove(all=True, apply_mix=True)
            # Smooth the body once (first in the stack, so the rig still deforms the result); keeps vertex groups.
            if obj is xb or obj.name == "Human_x":
                sub = obj.modifiers.new("sub", "SUBSURF"); sub.levels = 1; sub.render_levels = 1
                bpy.context.view_layer.objects.active = obj
                bpy.ops.object.modifier_move_to_index(modifier="sub", index=0)
                bpy.ops.object.modifier_apply(modifier="sub")
            # decimate only very dense clothing
            if len(obj.data.polygons) > 20000:
                m = obj.modifiers.new("dec", "DECIMATE"); m.ratio = 20000 / len(obj.data.polygons)
                bpy.context.view_layer.objects.active = obj
                bpy.ops.object.modifier_apply(modifier="dec")
    shrink_images(2048)
    bpy.ops.object.select_all(action="SELECT")
    path = os.path.join(OUT, name + ".glb")
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_skins=True, export_animations=False,
                              export_image_format="JPEG", export_image_quality=88, export_yup=True, export_apply=False)
    tris = sum(len(o.data.polygons) for o in keep if o.type == "MESH")
    print("WROTE", path, os.path.getsize(path), "faces", tris, [o.name for o in keep])
